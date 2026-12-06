import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  CHAT_TURN_TIMEOUT_MS,
  type ChatModelId,
  ChatModelIdSchema,
  IdSchema,
  MCP_PATH,
  type ProgressStepKey,
  ProgressStepKeySchema,
  type StudioChatMessage,
  StudioPostMessageOutputSchema,
  StudioReadChatOutputSchema,
  TERMINAL_JOB_STATUSES,
  TOKEN_PREFIXES,
} from "@loomcast/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { AGENT_VERSION } from "./agent-info";

// `studio-agent chat`: a project's Chat in the terminal. It talks to the server's MCP endpoint
// with a personal access token (the device token cannot read or post chats), posts each line as a
// turn the studio agent answers, and prints the replies as they are stored. The server has no
// token-authenticated live stream, so replies are read by polling `studio.read_chat`.

export const CHAT_USAGE = `Usage: studio-agent chat <project id | title words> [options]

Talk to a studio project's Chat from the terminal. Each message is answered by the studio agent,
as in the web app, and the web app shows it as written in the Mac terminal.

Options:
  -m, --message <text>     Send one message, print the reply and exit
  --stage <key>            The stage the messages are about (idea, research, script, voice, …)
  --model <id>             The model the turns run on: default, fable-5.2, opus-5.5, sonnet-5.5,
                           haiku-5.5 or codex (default: the Mac's default, which may delegate)
  --token-file <path>      An env file with LOOMCAST_MCP_TOKEN (default: LOOMCAST_TOKEN, then
                           <agent home>/mcp.env, then ~/.config/loomcast/mcp.env)
  --server <url>           The server (default: the paired server)
  --timeout <seconds>      How long to wait for a reply (default 10800, a turn's 3-hour limit)

In the interactive chat, /stage <key> changes the stage, /stage clears it, /quit leaves.
`;

/** How often the reply is polled, in milliseconds. */
export const CHAT_POLL_MS = 1_500;
/** As long as a turn may run (`CHAT_TURN_TIMEOUT_MS`, 3 hours). */
export const DEFAULT_CHAT_TIMEOUT_S = CHAT_TURN_TIMEOUT_MS / 1_000;

export interface ChatArgs {
  /** A project id, or words of its title to search for. */
  readonly project: string;
  readonly stage: ProgressStepKey | undefined;
  readonly model: ChatModelId | undefined;
  readonly message: string | undefined;
  readonly tokenFile: string | undefined;
  readonly server: string | undefined;
  readonly timeoutMs: number;
}

/** The arguments of `studio-agent chat`, or a usage error. */
export function parseChatArgs(
  args: readonly string[],
): { ok: true; value: ChatArgs } | { ok: false; error: string } {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(args);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  const { values, positionals } = parsed;
  const project = positionals.join(" ").trim();
  if (project.length === 0) {
    return { ok: false, error: "Name the project: its id or words of its title." };
  }
  let stage: ProgressStepKey | undefined;
  if (values.stage !== undefined) {
    const result = ProgressStepKeySchema.safeParse(values.stage);
    if (!result.success) {
      return {
        ok: false,
        error: `Unknown stage "${values.stage}"; use one of ${ProgressStepKeySchema.options.join(", ")}.`,
      };
    }
    stage = result.data;
  }
  let model: ChatModelId | undefined;
  if (values.model !== undefined) {
    const result = ChatModelIdSchema.safeParse(values.model);
    if (!result.success) {
      return {
        ok: false,
        error: `Unknown model "${values.model}"; use one of ${ChatModelIdSchema.options.join(", ")}.`,
      };
    }
    model = result.data;
  }
  if (values.message !== undefined && values.message.trim().length === 0) {
    return { ok: false, error: "The message is empty." };
  }
  let timeoutMs = DEFAULT_CHAT_TIMEOUT_S * 1_000;
  if (values.timeout !== undefined) {
    const seconds = Number(values.timeout);
    if (!/^\d+$/.test(values.timeout) || seconds < 1 || seconds > 86_400) {
      return { ok: false, error: "--timeout must be a whole number of seconds from 1 to 86400." };
    }
    timeoutMs = seconds * 1_000;
  }
  return {
    ok: true,
    value: {
      project,
      stage,
      model,
      message: values.message,
      tokenFile: values["token-file"],
      server: values.server,
      timeoutMs,
    },
  };
}

function parse(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    options: {
      message: { type: "string", short: "m" },
      stage: { type: "string" },
      model: { type: "string" },
      "token-file": { type: "string" },
      server: { type: "string" },
      timeout: { type: "string" },
    },
    allowPositionals: true,
    strict: true,
  });
}

/** `KEY=value` lines; blank lines, comments and an `export ` prefix are allowed. */
export function parseEnvText(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (match?.[1] === undefined || raw.trim().startsWith("#")) continue;
    let value = match[2] ?? "";
    if (/^(["']).*\1$/.test(value) && value.length >= 2) value = value.slice(1, -1);
    values.set(match[1], value);
  }
  return values;
}

/** Where the personal token comes from, in order; the first usable one wins. Never printed. */
export function resolveChatToken(options: {
  readonly tokenFile: string | undefined;
  readonly env: NodeJS.ProcessEnv;
  readonly agentHome: string;
  readonly home?: string;
  readonly read?: (path: string) => string;
}): { token: string; from: string } {
  const read = options.read ?? ((path: string) => readFileSync(path, "utf8"));
  const fromFile = (path: string): string | undefined => {
    let text: string;
    try {
      text = read(path);
    } catch {
      return undefined;
    }
    return parseEnvText(text).get("LOOMCAST_MCP_TOKEN");
  };
  const usable = (token: string | undefined): token is string =>
    (token?.startsWith(TOKEN_PREFIXES.mcp) ?? false) && !/\s/.test(token ?? " ");
  if (options.tokenFile !== undefined) {
    const token = fromFile(options.tokenFile);
    if (!usable(token)) {
      throw new Error(`${options.tokenFile} has no usable LOOMCAST_MCP_TOKEN (lc_mcp_…).`);
    }
    return { token, from: options.tokenFile };
  }
  const env = options.env.LOOMCAST_TOKEN?.trim();
  if (usable(env)) return { token: env, from: "LOOMCAST_TOKEN" };
  const files = [
    join(options.agentHome, "mcp.env"),
    join(options.home ?? homedir(), ".config", "loomcast", "mcp.env"),
  ];
  for (const path of files) {
    const token = fromFile(path);
    if (usable(token)) return { token, from: path };
  }
  throw new Error(
    "No personal access token. Create one in the web app (Settings → Access tokens, scopes mcp:read and mcp:write) " +
      `and put LOOMCAST_MCP_TOKEN=… in ${files[0]}, or pass --token-file.`,
  );
}

/** The MCP tools the chat calls, so tests can replace the server. */
export interface ChatTools {
  call(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

/** A tool's failure, as `"<code>: <message>"`. */
export class ChatToolError extends Error {
  override readonly name = "ChatToolError";
}

/** The chat's tools over the server's MCP endpoint, with the personal token as bearer token. */
export async function connectChatTools(serverUrl: string, token: string): Promise<ChatTools> {
  const client = new Client({ name: "loomcast-studio-agent-chat", version: AGENT_VERSION });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_PATH, serverUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return {
    async call(name, args) {
      const result = (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        structuredContent?: unknown;
        content?: { type: string; text?: string }[];
      };
      if (result.isError === true) {
        throw new ChatToolError(result.content?.[0]?.text ?? `${name} failed`);
      }
      return result.structuredContent;
    },
    close: () => client.close(),
  };
}

async function callParsed<S extends z.ZodType>(
  tools: ChatTools,
  schema: S,
  name: string,
  args: Record<string, unknown>,
): Promise<z.output<S>> {
  return schema.parse(await tools.call(name, args));
}

/** Only what the search reads of `workspace.list` and `studio.list_projects`. */
const WorkspacesSchema = z.object({
  workspaces: z.array(z.object({ id: IdSchema, name: z.string() })),
});
const ProjectsSchema = z.object({
  items: z.array(z.object({ id: IdSchema, title: z.string() })),
});

/** A project by id, or the one project whose title matches the words. */
export async function findProject(
  tools: ChatTools,
  query: string,
): Promise<{ id: string; title: string } | { error: string }> {
  if (IdSchema.safeParse(query).success) return { id: query, title: query };
  const { workspaces } = await callParsed(tools, WorkspacesSchema, "workspace.list", {});
  const found: { id: string; title: string; workspace: string }[] = [];
  for (const workspace of workspaces) {
    const page = await callParsed(tools, ProjectsSchema, "studio.list_projects", {
      workspaceId: workspace.id,
      q: query,
      status: "all",
      limit: 20,
    });
    for (const project of page.items) {
      found.push({ id: project.id, title: project.title, workspace: workspace.name });
    }
  }
  if (found.length === 1 && found[0] !== undefined) return found[0];
  if (found.length === 0) return { error: `No studio project matches "${query}".` };
  return {
    error: [
      `${found.length} projects match "${query}"; pass one id:`,
      ...found.map((project) => `  ${project.id}  ${project.title} (${project.workspace})`),
    ].join("\n"),
  };
}

/** A message as the terminal prints it. */
export function formatChatMessage(message: StudioChatMessage): string {
  const when = message.createdAt.slice(11, 16);
  const from =
    message.source === null
      ? ""
      : ` (${message.source.via === "terminal" ? "terminal" : "MCP"}${
          message.source.client === null ? "" : `, ${message.source.client}`
        })`;
  const stage = message.stage === null ? "" : ` [${message.stage}]`;
  if (message.kind === "system" || message.kind === "event") {
    return `· ${message.text}`;
  }
  return `${when} ${message.author}${from}${stage}:\n${message.text.trimEnd()}\n`;
}

export interface ChatTurnIo {
  readonly out: (text: string) => void;
  readonly status: (text: string) => void;
  /** Waits before the next poll; tests resolve at once. */
  readonly wait: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly now: () => number;
}

/** The result of one turn: how its job ended, or that waiting gave up. */
export type ChatTurnOutcome =
  | { readonly kind: "ended"; readonly status: string; readonly error: string | null }
  | { readonly kind: "timeout" }
  | { readonly kind: "stopped" };

/**
 * Posts one message as a turn and prints what arrives after it until the turn's job ends: the
 * studio agent's replies, events and anyone else's messages.
 */
export async function runChatTurn(
  tools: ChatTools,
  input: {
    readonly studioProjectId: string;
    readonly text: string;
    readonly stage: ProgressStepKey | undefined;
    readonly model?: ChatModelId | undefined;
    readonly client: string;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal;
  },
  io: ChatTurnIo,
): Promise<ChatTurnOutcome> {
  const posted = await callParsed(tools, StudioPostMessageOutputSchema, "studio.post_message", {
    studioProjectId: input.studioProjectId,
    text: input.text,
    ...(input.stage === undefined ? {} : { stage: input.stage }),
    ...(input.model === undefined ? {} : { model: input.model }),
    runAgent: true,
    via: "terminal",
    client: input.client,
    clientMessageId: randomUUID(),
  });
  const job = posted.job;
  if (job === null) return { kind: "ended", status: "succeeded", error: null };
  let cursor = posted.message.id;
  let lastStatus = "";
  const deadline = io.now() + input.timeoutMs;
  for (;;) {
    if (input.signal?.aborted === true) return { kind: "stopped" };
    const read = await callParsed(tools, StudioReadChatOutputSchema, "studio.read_chat", {
      studioProjectId: input.studioProjectId,
      after: cursor,
      jobId: job.id,
      limit: 200,
    });
    for (const message of read.messages) io.out(`${formatChatMessage(message)}\n`);
    cursor = read.cursor ?? cursor;
    const status = read.job?.status ?? job.status;
    if (status !== lastStatus) {
      lastStatus = status;
      io.status(`(${status})`);
    }
    if ((TERMINAL_JOB_STATUSES as readonly string[]).includes(status)) {
      const error = read.job?.error ?? null;
      return {
        kind: "ended",
        status,
        error: error === null ? null : `${error.code}: ${error.message}`,
      };
    }
    if (io.now() >= deadline) return { kind: "timeout" };
    await io.wait(CHAT_POLL_MS, input.signal);
  }
}

/** The client label the web app shows beside terminal messages. */
export function terminalClientLabel(host: string = hostname()): string {
  return `studio-agent chat on ${host.replace(/\.local$/, "")}`.slice(0, 80);
}

/** The last messages of the chat, printed before the prompt for context. */
export async function printRecent(
  tools: ChatTools,
  studioProjectId: string,
  count: number,
  out: (text: string) => void,
): Promise<string | null> {
  const read = await callParsed(tools, StudioReadChatOutputSchema, "studio.read_chat", {
    studioProjectId,
    limit: count,
  });
  for (const message of read.messages) out(`${formatChatMessage(message)}\n`);
  return read.cursor;
}

/** Resolves after `ms`, or at once when `signal` aborts. */
export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}
