#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type ProgressStepKey, ProgressStepKeySchema } from "@loomcast/contracts";
import { startAgent } from "./agent";
import { AGENT_VERSION, detectPlatform } from "./agent-info";
import {
  CHAT_USAGE,
  type ChatTools,
  connectChatTools,
  delay,
  findProject,
  parseChatArgs,
  printRecent,
  resolveChatToken,
  runChatTurn,
  terminalClientLabel,
} from "./chat";
import {
  type AgentConfig,
  CONFIG_KEYS,
  configIsShared,
  isConfigKey,
  isSecretName,
  isUnsettableConfigKey,
  loadConfig,
  readSecret,
  redactConfig,
  SECRET_NAMES,
  saveConfig,
  secretsFile,
  setConfigValue,
  setSecret,
  UNSETTABLE_CONFIG_KEYS,
  unsetConfigValue,
  unsetSecret,
} from "./config";
import { createHandlers } from "./jobs";
import { createLogger, isLogLevel, LOG_LEVELS } from "./logger";
import { pairDevice, sharesDefaultWorkspace } from "./pair";
import { type AgentPaths, resolveAgentPaths } from "./paths";
import { listenForWorkers, readSchedule } from "./scheduler";
import {
  currentServiceEnvironment,
  installService,
  type ServiceEnvironment,
  servicePaths,
  serviceStatus,
  uninstallService,
} from "./service";
import type { CmProbe } from "./tools/availability";

/** Where a command writes its output; replaced in tests. */
export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly env: NodeJS.ProcessEnv;
  /** Replaces the launchd environment in tests. */
  readonly service?: ServiceEnvironment;
  /**
   * Reads a secret value: hidden input on a terminal, else the first line of stdin. Secrets are
   * never taken from the command line, where they would show in the process list and history.
   */
  readonly readSecret?: (prompt: string) => Promise<string>;
  /** Opens the chat's MCP tools; replaced in tests. */
  readonly connectChat?: (serverUrl: string, token: string) => Promise<ChatTools>;
}

const USAGE = `Usage: studio-agent <command> [options]

Commands:
  pair --server <url> --code <code> [--name <name>] [--workspace-root <dir>]
       [--cm-path <path>] [--cm-root <dir>]
                         Pair this Mac with a Loomcast server
  run [--log-level <level>]
                         Connect to the server and run jobs until stopped
  status                 Show the configuration (the device token is redacted)
  chat <project> [-m <text>] [--stage <key>] [--model <id>] [--token-file <path>]
                         Talk to a studio project's Chat from this terminal
  config set <key> <value> | config unset <key>
                         Change a setting: ${CONFIG_KEYS.join(", ")}
  service install|uninstall|status
                         Manage the launchd agent that keeps \`run\` going in the background
  secrets set|unset voice-provider-key
                         Store or remove the TTS provider key (read from stdin, never an argument)

Options:
  -h, --help             Show this help
  -v, --version          Show the version
`;

type Command = (args: readonly string[], io: CliIo) => Promise<number>;

const commands: Readonly<Record<string, Command>> = {
  chat: chatCommand,
  config: configCommand,
  pair: pairCommand,
  run: runCommand,
  secrets: secretsCommand,
  service: serviceCommand,
  status: statusCommand,
};

/** Runs one CLI invocation and returns the process exit code. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || name === "-h" || name === "--help" || name === "help") {
    io.stdout(USAGE);
    return name === undefined ? 1 : 0;
  }
  if (name === "-v" || name === "--version") {
    io.stdout(`${AGENT_VERSION}\n`);
    return 0;
  }
  const command = commands[name];
  if (command === undefined) {
    io.stderr(`Unknown command "${name}".\n\n${USAGE}`);
    return 1;
  }
  try {
    return await command(rest, io);
  } catch (error) {
    io.stderr(`studio-agent ${name}: ${(error as Error).message}\n`);
    return 1;
  }
}

async function pairCommand(args: readonly string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      server: { type: "string" },
      code: { type: "string" },
      name: { type: "string" },
      "workspace-root": { type: "string" },
      "cm-path": { type: "string" },
      "cm-root": { type: "string" },
    },
    strict: true,
  });
  if (values.server === undefined || values.code === undefined) {
    io.stderr(
      "Usage: studio-agent pair --server <url> --code <code> [--name <name>] [--workspace-root <dir>] [--cm-path <path>] [--cm-root <dir>]\n",
    );
    return 1;
  }
  const paths = resolveAgentPaths(io.env);
  const config = await pairDevice(
    {
      server: values.server,
      code: values.code,
      name: values.name ?? hostname(),
      ...(values["workspace-root"] === undefined
        ? {}
        : { workspaceRoot: values["workspace-root"] }),
      ...(values["cm-path"] === undefined ? {} : { cmPath: values["cm-path"] }),
      ...(values["cm-root"] === undefined ? {} : { cmRoot: values["cm-root"] }),
    },
    paths,
  );
  io.stdout(
    `Paired with ${config.serverUrl} as device ${config.deviceId}.\n` +
      `The device token is stored in ${paths.configFile}.\n` +
      `Workspace: ${config.workspaceRoot}\n` +
      (config.cmPath === undefined ? "" : `cm: ${config.cmPath}\n`) +
      (config.cmRoot === undefined ? "" : `cm workspace: ${config.cmRoot}\n`) +
      "Start the agent with `studio-agent run`.\n",
  );
  if (sharesDefaultWorkspace(config)) {
    io.stderr(
      `Warning: this agent talks to a server on this Mac but uses ${config.workspaceRoot}, the production agent's workspace root. ` +
        "Give it its own with `studio-agent config set workspaceRoot ~/Loomcast-local`.\n",
    );
  }
  const service = io.service ?? currentServiceEnvironment(io.env);
  if (existsSync(servicePaths(service.homeDir).plist)) {
    io.stdout(
      "The launchd service is installed; run `studio-agent service install` to restart it.\n",
    );
  }
  return 0;
}

/** Log level of `run` when `--log-level` is not given. */
const LOG_LEVEL_ENV = "LOOMCAST_AGENT_LOG_LEVEL";

async function runCommand(args: readonly string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: { "log-level": { type: "string" } },
    strict: true,
  });
  const level = values["log-level"] ?? io.env[LOG_LEVEL_ENV] ?? "info";
  if (!isLogLevel(level)) {
    io.stderr(`Unknown log level "${level}"; use one of ${LOG_LEVELS.join(", ")}.\n`);
    return 1;
  }
  const paths = resolveAgentPaths(io.env);
  const config = loadConfig(paths);
  if (config === null) {
    io.stderr("This Mac is not paired. Run `studio-agent pair --server <url> --code <code>`.\n");
    return 1;
  }
  const log = createLogger({ level, write: io.stderr });
  const schedule = readSchedule(paths.home);
  const handlers = await createHandlers({
    config,
    paths,
    log,
    researchPaused: schedule?.researchPaused,
  });
  // One line, so a wrong agent home or server is obvious at a glance.
  io.stderr(`${startLine(config, paths, handlers.cm.probe())}\n`);
  const resourceUnits = schedule?.units;
  const agent = startAgent({ config, paths, handlers, log, resourceUnits });
  let stopScheduler: (() => void) | undefined;
  if (agent.runner.resources) {
    agent.runner.resources.pause("starting");
    try {
      stopScheduler = await listenForWorkers(paths.home, agent.runner.resources, log);
    } catch (error) {
      await agent.stop();
      throw error;
    }
  }

  const onSignal = (signal: NodeJS.Signals): void => {
    log.info("stopping", { signal });
    void agent.stop();
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const reason = await agent.done;
  stopScheduler?.();
  process.off("SIGINT", onSignal);
  process.off("SIGTERM", onSignal);
  log.info("studio agent stopped", { reason });
  // Every stop reason is final: restarting cannot fix a revoked token or a superseded connection,
  // so the exit is clean and launchd does not restart the agent.
  return 0;
}

/** `server … · home … · workspace … · cm v…`, with the home directory shortened to `~`. */
export function startLine(
  config: AgentConfig,
  paths: AgentPaths,
  cm: CmProbe | null,
  home: string = homedir(),
): string {
  const tilde = (path: string) =>
    path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
  const cmPart = cm === null ? "cm not available" : `cm v${cm.cmVersion.replace(/^v/, "")}`;
  return `server ${config.serverUrl} · home ${tilde(paths.home)} · workspace ${tilde(config.workspaceRoot)} · ${cmPart}`;
}

/**
 * `studio-agent chat`: posts to a project's Chat with a personal token and prints the studio
 * agent's replies. With `-m` it sends one message and exits (0 when the turn succeeded); without,
 * it reads lines from the terminal until `/quit` or end of input.
 */
async function chatCommand(args: readonly string[], io: CliIo): Promise<number> {
  if (args.includes("-h") || args.includes("--help")) {
    io.stdout(CHAT_USAGE);
    return 0;
  }
  const parsed = parseChatArgs(args);
  if (!parsed.ok) {
    io.stderr(`${parsed.error}\n\n${CHAT_USAGE}`);
    return 2;
  }
  const options = parsed.value;
  const paths = resolveAgentPaths(io.env);
  const config = loadConfig(paths);
  const server = options.server ?? config?.serverUrl;
  if (server === undefined) {
    io.stderr("This Mac is not paired; pass --server <url>.\n");
    return 1;
  }
  const { token } = resolveChatToken({
    tokenFile: options.tokenFile,
    env: io.env,
    agentHome: paths.home,
  });
  const tools = await (io.connectChat ?? connectChatTools)(server, token);
  try {
    const project = await findProject(tools, options.project);
    if ("error" in project) {
      io.stderr(`${project.error}\n`);
      return 2;
    }
    const client = terminalClientLabel();
    const turnIo = {
      out: io.stdout,
      status: (text: string) => io.stderr(`${text}\n`),
      wait: delay,
      now: Date.now,
    };
    const send = async (text: string, stage: typeof options.stage, signal?: AbortSignal) => {
      const outcome = await runChatTurn(
        tools,
        {
          studioProjectId: project.id,
          text,
          stage,
          ...(options.model === undefined ? {} : { model: options.model }),
          client,
          timeoutMs: options.timeoutMs,
          ...(signal === undefined ? {} : { signal }),
        },
        turnIo,
      );
      switch (outcome.kind) {
        case "ended":
          if (outcome.status !== "succeeded") {
            io.stderr(
              `The turn ${outcome.status}${outcome.error === null ? "" : `: ${outcome.error}`}.\n`,
            );
          }
          return outcome.status === "succeeded";
        case "timeout":
          io.stderr("Stopped waiting; the turn goes on and its reply shows in the web app.\n");
          return false;
        case "stopped":
          io.stderr("Stopped waiting; the turn goes on in the background.\n");
          return false;
      }
    };
    if (options.message !== undefined) {
      return (await send(options.message, options.stage)) ? 0 : 1;
    }
    return await chatRepl(project, options.stage, tools, send, io);
  } finally {
    await tools.close();
  }
}

/** The interactive chat: one turn per line, `/stage` and `/quit`. */
async function chatRepl(
  project: { id: string; title: string },
  initialStage: ProgressStepKey | undefined,
  tools: ChatTools,
  send: (
    text: string,
    stage: ProgressStepKey | undefined,
    signal?: AbortSignal,
  ) => Promise<boolean>,
  io: CliIo,
): Promise<number> {
  const { createInterface } = await import("node:readline/promises");
  let stage = initialStage;
  io.stderr(
    `Chat of ${project.title === project.id ? `project ${project.id}` : `"${project.title}"`}. /stage <key> sets the stage, /quit leaves.\n`,
  );
  await printRecent(tools, project.id, 6, io.stdout);
  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
    terminal: process.stdin.isTTY,
  });
  let turn: AbortController | null = null;
  rl.on("SIGINT", () => {
    if (turn !== null) turn.abort();
    else rl.close();
  });
  try {
    for (;;) {
      let line: string;
      try {
        line = (await rl.question(stage === undefined ? "you> " : `you [${stage}]> `)).trim();
      } catch {
        return 0;
      }
      if (line.length === 0) continue;
      if (line === "/quit" || line === "/exit") return 0;
      if (line === "/stage" || line.startsWith("/stage ")) {
        const key = line.slice("/stage".length).trim();
        if (key.length === 0) {
          stage = undefined;
          io.stderr("No stage.\n");
          continue;
        }
        const parsed = ProgressStepKeySchema.safeParse(key);
        if (!parsed.success) {
          io.stderr(`Unknown stage; use one of ${ProgressStepKeySchema.options.join(", ")}.\n`);
          continue;
        }
        stage = parsed.data;
        continue;
      }
      turn = new AbortController();
      try {
        await send(line, stage, turn.signal);
      } finally {
        turn = null;
      }
    }
  } finally {
    rl.close();
  }
}

const CONFIG_USAGE = `Usage: studio-agent config set <key> <value>
       studio-agent config unset <key>
Keys: ${CONFIG_KEYS.join(", ")} (unset: ${UNSETTABLE_CONFIG_KEYS.join(", ")})
The server, device and token change only by pairing again.
`;

async function configCommand(args: readonly string[], io: CliIo): Promise<number> {
  const { positionals } = parseArgs({
    args: [...args],
    options: {},
    allowPositionals: true,
    strict: true,
  });
  const [action, key, value, ...extra] = positionals;
  const paths = resolveAgentPaths(io.env);
  const config = loadConfig(paths);
  if (config === null) {
    io.stderr("This Mac is not paired. Run `studio-agent pair --server <url> --code <code>`.\n");
    return 1;
  }
  let next: AgentConfig;
  if (
    action === "set" &&
    key !== undefined &&
    isConfigKey(key) &&
    value !== undefined &&
    extra.length === 0
  ) {
    next = setConfigValue(config, key, value);
  } else if (
    action === "unset" &&
    key !== undefined &&
    isUnsettableConfigKey(key) &&
    value === undefined
  ) {
    next = unsetConfigValue(config, key);
  } else {
    io.stderr(CONFIG_USAGE);
    return 1;
  }
  saveConfig(paths, next);
  const shown =
    action === "unset"
      ? `Removed ${key}`
      : `Set ${key} to ${key?.startsWith("concurrency.") ? next.concurrency[key.slice(12) as keyof AgentConfig["concurrency"]] : next[key as "workspaceRoot"]}`;
  io.stdout(
    `${shown} in ${paths.configFile}.\nRestart the agent (\`studio-agent run\`, or \`studio-agent service install\`) to use it.\n`,
  );
  return 0;
}

const SERVICE_USAGE = "Usage: studio-agent service install|uninstall|status\n";

async function serviceCommand(args: readonly string[], io: CliIo): Promise<number> {
  const { positionals } = parseArgs({
    args: [...args],
    options: {},
    allowPositionals: true,
    strict: true,
  });
  const [action, ...extra] = positionals;
  const service = io.service ?? currentServiceEnvironment(io.env);
  if (extra.length > 0) {
    io.stderr(SERVICE_USAGE);
    return 1;
  }
  switch (action) {
    case "install": {
      if (loadConfig(resolveAgentPaths(io.env)) === null) {
        io.stderr("Pair this Mac before installing the service (`studio-agent pair`).\n");
        return 1;
      }
      const paths = await installService(service);
      io.stdout(
        `Installed and started the studio agent service.\nPlist: ${paths.plist}\nLog: ${paths.logFile}\n`,
      );
      return 0;
    }
    case "uninstall": {
      const removed = await uninstallService(service);
      io.stdout(
        removed
          ? "Stopped and removed the studio agent service.\n"
          : "The service is not installed.\n",
      );
      return 0;
    }
    case "status": {
      const status = await serviceStatus(service);
      io.stdout(
        `Plist: ${status.paths.plist} (${status.installed ? "installed" : "not installed"})\n`,
      );
      io.stdout(`Log: ${status.paths.logFile}\n`);
      if (!status.loaded) {
        io.stdout("Service: not loaded\n");
        return 0;
      }
      io.stdout(`Service: loaded, state ${status.state ?? "unknown"}`);
      io.stdout(status.pid === undefined ? "\n" : `, pid ${status.pid}\n`);
      if (status.lastExitCode !== undefined) {
        io.stdout(`Last exit code: ${status.lastExitCode}\n`);
      }
      return 0;
    }
    default:
      io.stderr(SERVICE_USAGE);
      return 1;
  }
}

const SECRETS_USAGE = `Usage: studio-agent secrets set|unset <name>
Names: ${Object.keys(SECRET_NAMES).join(", ")}
The value is read from stdin (hidden on a terminal), for example:
  pbpaste | studio-agent secrets set voice-provider-key
`;

async function secretsCommand(args: readonly string[], io: CliIo): Promise<number> {
  const { positionals } = parseArgs({
    args: [...args],
    options: {},
    allowPositionals: true,
    strict: true,
  });
  const [action, name, ...extra] = positionals;
  if (name === undefined || !isSecretName(name) || extra.length > 0) {
    io.stderr(SECRETS_USAGE);
    return 1;
  }
  const paths = resolveAgentPaths(io.env);
  switch (action) {
    case "set": {
      const read = io.readSecret ?? readSecretFromStdin;
      const value = await read(`Enter the ${name}: `);
      setSecret(paths, name, value);
      io.stdout(`Stored the ${name} in ${secretsFile(paths)} (readable only by you).\n`);
      return 0;
    }
    case "unset":
      io.stdout(unsetSecret(paths, name) ? `Removed the ${name}.\n` : `The ${name} is not set.\n`);
      return 0;
    default:
      io.stderr(SECRETS_USAGE);
      return 1;
  }
}

/** A secret from stdin: typed without echo on a terminal, else the first line of piped input. */
async function readSecretFromStdin(prompt: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) {
    let text = "";
    for await (const chunk of stdin) {
      text += String(chunk);
      if (text.includes("\n") || text.length > 4_096) {
        break;
      }
    }
    return text.split(/\r?\n/)[0] ?? "";
  }
  const { createInterface } = await import("node:readline");
  const { Writable } = await import("node:stream");
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) {
        stderr.write(chunk as Buffer);
      }
      done();
    },
  });
  const rl = createInterface({ input: stdin, output, terminal: true });
  stderr.write(prompt);
  muted = true;
  try {
    return await new Promise<string>((resolve) => rl.question("", resolve));
  } finally {
    rl.close();
    stderr.write("\n");
  }
}

async function statusCommand(args: readonly string[], io: CliIo): Promise<number> {
  parseArgs({ args: [...args], options: {}, strict: true });
  const paths = resolveAgentPaths(io.env);
  io.stdout(`Loomcast studio agent ${AGENT_VERSION} (${detectPlatform()})\n`);
  io.stdout(`Config: ${paths.configFile}\n`);
  const config = loadConfig(paths);
  if (config === null) {
    io.stdout("Status: not paired. Run `studio-agent pair --server <url> --code <code>`.\n");
    return 0;
  }
  io.stdout(`Status: paired\n${JSON.stringify(redactConfig(config), null, 2)}\n`);
  io.stdout(
    `Voice provider key: ${readSecret(paths, "voice-provider-key") === undefined ? "not set" : "set"}\n`,
  );
  if (configIsShared(paths)) {
    io.stderr(`Warning: ${paths.configFile} is readable by other users; run chmod 600 on it.\n`);
  }
  return 0;
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  const io: CliIo = {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    env: process.env,
  };
  process.exitCode = await runCli(process.argv.slice(2), io);
}
