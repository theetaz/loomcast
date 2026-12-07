import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import {
  type ChatRouting,
  type ChatRoutingKind,
  ChatRoutingSchema,
  type ChatRuntime,
  resolveChatRouting,
} from "@loomcast/contracts";

/** The second producer runtime's CLI name, looked up on PATH unless `codexPath` says otherwise. */
export const DEFAULT_CODEX_COMMAND = "codex";

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The absolute path of a program: `command` itself when it is an absolute, executable path,
 * else the first match on PATH, then in `~/.local/bin` (where the CLI installs itself, and which a
 * service's PATH often lacks). Null when it is nowhere.
 */
export function findProgram(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string | null {
  if (isAbsolute(command)) return isExecutableFile(command) ? command : null;
  if (command.includes("/")) return null;
  const dirs = [...(env.PATH ?? "").split(delimiter).filter(Boolean), join(home, ".local", "bin")];
  for (const dir of dirs) {
    const candidate = join(dir, command);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

/** What this Mac can run chat turns and delegated steps on. */
export interface ChatRuntimes {
  /** The runtimes it reports in `hello` (`claude` always). */
  readonly runtimes: readonly ChatRuntime[];
  /** The second runtime's CLI, absolute, or null when it is not installed. */
  readonly codexPath: string | null;
}

/** Detects the runtimes: the producer runtime always, the second one when its CLI is found. */
export function detectChatRuntimes(
  config: { readonly codexPath?: string | undefined },
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): ChatRuntimes {
  const codexPath = findProgram(config.codexPath ?? DEFAULT_CODEX_COMMAND, env, home);
  return { runtimes: codexPath === null ? ["claude"] : ["claude", "codex"], codexPath };
}

/** `<agent home>/routing.json`: the owner's routing table as a file, optional. */
export function routingFile(agentHome: string): string {
  return join(agentHome, "routing.json");
}

/**
 * The routing this Mac uses: the defaults, then `routing.json` in the agent's home, then the
 * config's `routing` (set with `studio-agent config set routing.<kind> <model>`). A missing or
 * invalid file is ignored, with the reason in `problem`.
 */
export function loadChatRouting(
  agentHome: string,
  configRouting: ChatRouting | undefined,
): { routing: Record<ChatRoutingKind, string>; problem: string | null } {
  let fromFile: ChatRouting = {};
  let problem: string | null = null;
  try {
    const text = readFileSync(routingFile(agentHome), "utf8");
    const parsed = ChatRoutingSchema.safeParse(JSON.parse(text));
    if (parsed.success) fromFile = parsed.data;
    else problem = "routing.json is not a map of step kinds to chat model ids; it was ignored";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      problem = "routing.json could not be read; it was ignored";
    }
  }
  return { routing: resolveChatRouting({ ...fromFile, ...(configRouting ?? {}) }), problem };
}
