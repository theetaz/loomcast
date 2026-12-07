import { join } from "node:path";
import type { StudioChatMessage } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import {
  ChatToolError,
  type ChatTools,
  findProject,
  parseChatArgs,
  parseEnvText,
  resolveChatToken,
  runChatTurn,
  terminalClientLabel,
} from "../src/chat";
import { type CliIo, runCli } from "../src/cli";
import { ConfigError, saveConfig, setConfigValue, unsetConfigValue } from "../src/config";
import { ids, tempAgentPaths, testConfig } from "./helpers";

const PROJECT = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const MESSAGE = "4fa06dbc-c18e-4a5c-9d7f-6e5b8c9daeb4";
const REPLY = "5ab17ecd-d29f-4b6d-8e80-7f6c9d0ebfc5";
const TOKEN = `lc_mcp_${"Z9y8X7w6V5".repeat(4)}`;

describe("chat arguments", () => {
  it("takes a project, a message, a stage and a token file", () => {
    expect(
      parseChatArgs([PROJECT, "-m", "Where are we?", "--stage", "script", "--token-file", "t.env"]),
    ).toEqual({
      ok: true,
      value: {
        project: PROJECT,
        stage: "script",
        model: undefined,
        message: "Where are we?",
        tokenFile: "t.env",
        server: undefined,
        timeoutMs: 3 * 60 * 60_000,
      },
    });
    const search = parseChatArgs(["escalator", "toon", "--timeout", "60"]);
    expect(search).toMatchObject({
      ok: true,
      value: { project: "escalator toon", timeoutMs: 60_000 },
    });
  });

  it("refuses a missing project, an unknown stage, an empty message and bad options", () => {
    for (const args of [
      [],
      ["-m", "hi"],
      [PROJECT, "--stage", "edit"],
      [PROJECT, "-m", "  "],
      [PROJECT, "--timeout", "soon"],
      [PROJECT, "--unknown"],
    ]) {
      expect(parseChatArgs(args).ok, args.join(" ")).toBe(false);
    }
  });

  it("exits 2 with the usage for bad arguments", async () => {
    const paths = tempAgentPaths();
    const err: string[] = [];
    const io: CliIo = {
      stdout: () => {},
      stderr: (text) => err.push(text),
      env: { LOOMCAST_AGENT_HOME: paths.home },
    };
    expect(await runCli(["chat", PROJECT, "--stage", "edit"], io)).toBe(2);
    expect(err.join("")).toContain("Unknown stage");
    expect(err.join("")).toContain("Usage: studio-agent chat");
  });
});

describe("chat token", () => {
  const files = (map: Record<string, string>) => (path: string) => {
    const text = map[path];
    if (text === undefined) throw new Error("ENOENT");
    return text;
  };

  it("reads env files with comments, exports and quotes", () => {
    expect(
      parseEnvText(`# token\nexport LOOMCAST_MCP_TOKEN="${TOKEN}"\nOTHER=1\n`).get(
        "LOOMCAST_MCP_TOKEN",
      ),
    ).toBe(TOKEN);
  });

  it("prefers --token-file, then LOOMCAST_TOKEN, then the agent home, then ~/.config/loomcast", () => {
    const agentHome = "/agent";
    const home = "/home";
    const agentFile = join(agentHome, "mcp.env");
    const userFile = join(home, ".config", "loomcast", "mcp.env");
    const read = files({
      "/t.env": `LOOMCAST_MCP_TOKEN=${TOKEN}`,
      [agentFile]: `LOOMCAST_MCP_TOKEN=${TOKEN}a`,
      [userFile]: `LOOMCAST_MCP_TOKEN=${TOKEN}b`,
    });
    const base = { agentHome, home, read };
    expect(resolveChatToken({ ...base, tokenFile: "/t.env", env: {} }).from).toBe("/t.env");
    expect(
      resolveChatToken({ ...base, tokenFile: undefined, env: { LOOMCAST_TOKEN: TOKEN } }).from,
    ).toBe("LOOMCAST_TOKEN");
    expect(resolveChatToken({ ...base, tokenFile: undefined, env: {} })).toEqual({
      token: `${TOKEN}a`,
      from: agentFile,
    });
    expect(
      resolveChatToken({
        agentHome,
        home,
        tokenFile: undefined,
        env: {},
        read: files({ [userFile]: `LOOMCAST_MCP_TOKEN=${TOKEN}b` }),
      }).from,
    ).toBe(userFile);
  });

  it("refuses device tokens and missing tokens without printing a secret", () => {
    const device = `lc_dev_${"A1b2C3d4E5".repeat(4)}xyz`;
    const read = files({ "/t.env": `LOOMCAST_MCP_TOKEN=${device}` });
    expect(() =>
      resolveChatToken({ tokenFile: "/t.env", env: {}, agentHome: "/a", home: "/h", read }),
    ).toThrow(/no usable LOOMCAST_MCP_TOKEN/);
    try {
      resolveChatToken({ tokenFile: undefined, env: {}, agentHome: "/a", home: "/h", read });
    } catch (error) {
      expect((error as Error).message).not.toContain("lc_dev_A");
      expect((error as Error).message).toContain("Settings");
    }
  });
});

function message(overrides: Partial<StudioChatMessage>): StudioChatMessage {
  return {
    id: REPLY,
    kind: "assistant",
    author: "Studio agent",
    authorUserId: null,
    source: null,
    text: "Script stage, in the escalator folder.",
    stage: null,
    jobId: ids.job,
    createdAt: "2026-12-06T12:00:00.000Z",
    ...overrides,
  };
}

const job = (status: string) => ({
  id: ids.job,
  type: "producer.chat",
  status,
  workspaceId: ids.workspace,
  conversationId: "3e9f5cab-b07d-4f4b-8c6e-5d4a7b8c9da3",
  claimedByDevice: null,
  attempt: 1,
  maxAttempts: 1,
  error:
    status === "failed" ? { code: "producer_failed", message: "It broke", retryable: false } : null,
  createdAt: "2026-12-06T12:00:00.000Z",
  dispatchedAt: null,
  startedAt: null,
  finishedAt: null,
  cancelRequestedAt: null,
});

/** Tools that answer post_message once and then read_chat from `reads`, in order. */
function fakeTools(reads: unknown[]): ChatTools & { calls: [string, Record<string, unknown>][] } {
  const calls: [string, Record<string, unknown>][] = [];
  return {
    calls,
    async call(name, args) {
      calls.push([name, args]);
      if (name === "studio.post_message") {
        return {
          conversationId: "3e9f5cab-b07d-4f4b-8c6e-5d4a7b8c9da3",
          message: {
            id: MESSAGE,
            conversationId: "3e9f5cab-b07d-4f4b-8c6e-5d4a7b8c9da3",
            role: "user",
            authorUserId: ids.device,
            jobId: ids.job,
            clientMessageId: null,
            content: { text: String(args.text) },
            createdAt: "2026-12-06T12:00:00.000Z",
          },
          job: job("queued"),
        };
      }
      if (name === "studio.read_chat") {
        const next = reads.shift();
        if (next === undefined) throw new Error("read too often");
        return next;
      }
      throw new ChatToolError(`forbidden: ${name}`);
    },
    close: async () => {},
  };
}

const read = (messages: StudioChatMessage[], status: string) => ({
  conversationId: "3e9f5cab-b07d-4f4b-8c6e-5d4a7b8c9da3",
  messages,
  cursor: messages.at(-1)?.id ?? MESSAGE,
  job: job(status),
});

describe("a chat turn", () => {
  const io = () => {
    const out: string[] = [];
    const status: string[] = [];
    let clock = 0;
    return {
      out,
      statusLines: status,
      io: {
        out: (text: string) => out.push(text),
        status: (text: string) => status.push(text),
        wait: async (ms: number) => {
          clock += ms;
        },
        now: () => clock,
      },
    };
  };

  it("posts as the terminal with runAgent and prints the reply until the job ends", async () => {
    const tools = fakeTools([
      read([], "running"),
      read([message({})], "running"),
      read([], "succeeded"),
    ]);
    const run = io();
    const outcome = await runChatTurn(
      tools,
      {
        studioProjectId: PROJECT,
        text: "Where are we?",
        stage: "script",
        client: "studio-agent chat on test",
        timeoutMs: 60_000,
      },
      run.io,
    );
    expect(outcome).toEqual({ kind: "ended", status: "succeeded", error: null });
    expect(tools.calls[0]).toEqual([
      "studio.post_message",
      expect.objectContaining({
        studioProjectId: PROJECT,
        text: "Where are we?",
        stage: "script",
        runAgent: true,
        via: "terminal",
        client: "studio-agent chat on test",
      }),
    ]);
    // Each read continues after the last message seen, for the posted turn's job.
    expect(tools.calls[1]?.[1]).toMatchObject({ after: MESSAGE, jobId: ids.job });
    expect(tools.calls[3]?.[1]).toMatchObject({ after: REPLY });
    expect(run.out.join("")).toContain("Studio agent:\nScript stage, in the escalator folder.");
    expect(run.statusLines).toEqual(["(running)", "(succeeded)"]);
  });

  it("reports a failed turn and gives up at the timeout", async () => {
    const failed = await runChatTurn(
      fakeTools([read([], "failed")]),
      { studioProjectId: PROJECT, text: "x", stage: undefined, client: "c", timeoutMs: 1_000 },
      io().io,
    );
    expect(failed).toEqual({ kind: "ended", status: "failed", error: "producer_failed: It broke" });
    const slow = await runChatTurn(
      fakeTools([read([], "running"), read([], "running")]),
      { studioProjectId: PROJECT, text: "x", stage: undefined, client: "c", timeoutMs: 1_500 },
      io().io,
    );
    expect(slow).toEqual({ kind: "timeout" });
  });

  it("labels the terminal with the Mac's name", () => {
    expect(terminalClientLabel("Studio-Mac.local")).toBe("studio-agent chat on Studio-Mac");
  });
});

describe("finding a project", () => {
  it("takes an id as is and searches titles across workspaces otherwise", async () => {
    const calls: string[] = [];
    const project = (id: string, title: string) => ({ id, title });
    const tools: ChatTools = {
      async call(name, args) {
        calls.push(name);
        if (name === "workspace.list") {
          return {
            workspaces: [
              { id: ids.workspace, slug: "a", name: "Unfolded" },
              { id: ids.device, slug: "b", name: "Cutaway" },
            ].map((workspace) => ({
              ...workspace,
              description: null,
              status: "active",
              createdBy: ids.device,
              createdAt: "2026-12-06T12:00:00.000Z",
              updatedAt: "2026-12-06T12:00:00.000Z",
              archivedAt: null,
            })),
          };
        }
        return {
          items: args.workspaceId === ids.workspace ? [project(PROJECT, "Escalator")] : [],
          nextCursor: null,
        };
      },
      close: async () => {},
    };
    expect(await findProject(tools, PROJECT)).toEqual({ id: PROJECT, title: PROJECT });
    expect(calls).toEqual([]);
    const found = await findProject(tools, "escalator");
    expect(found).toMatchObject({ id: PROJECT, title: "Escalator" });
  });
});

describe("chatShell setting", () => {
  it("is set with true or false, unset back to off, and printed by config set", async () => {
    const config = testConfig();
    expect(setConfigValue(config, "chatShell", "true").chatShell).toBe(true);
    expect(setConfigValue(config, "chatShell", "False").chatShell).toBe(false);
    expect(() => setConfigValue(config, "chatShell", "yes")).toThrow(ConfigError);
    expect(unsetConfigValue({ ...config, chatShell: true }, "chatShell").chatShell).toBeUndefined();

    const paths = tempAgentPaths();
    saveConfig(paths, config);
    const out: string[] = [];
    const io: CliIo = {
      stdout: (text) => out.push(text),
      stderr: () => {},
      env: { LOOMCAST_AGENT_HOME: paths.home },
    };
    expect(await runCli(["config", "set", "chatShell", "true"], io)).toBe(0);
    expect(out.join("")).toContain("Set chatShell to true");
  });
});
