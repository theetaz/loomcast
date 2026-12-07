import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import {
  CHAT_ROUTING_KINDS,
  ChatModelIdSchema,
  type ChatRoutingKind,
  ChatRoutingSchema,
  type Credits,
  CreditsSchema,
  DeviceTokenSecretSchema,
  IdSchema,
  TOKEN_PREFIXES,
} from "@loomcast/contracts";
import { z } from "zod";
import type { AgentPaths } from "./paths";
import {
  ensurePrivateDir,
  isNotFound,
  PRIVATE_FILE_MODE,
  writePrivateFileAtomic,
} from "./private-fs";
import { normalizeServerUrl } from "./server-url";

/** Jobs run at the same time per concurrency class, unless the config says otherwise. */
export const DEFAULT_CONCURRENCY: Credits = { producer: 1, render: 1, tool: 1 };

/** `~/Loomcast`: producer sessions work in `<workspaceRoot>/projects/<workspaceId>`. */
export function defaultWorkspaceRoot(): string {
  return join(homedir(), "Loomcast");
}

export const AgentConfigSchema = z.object({
  serverUrl: z.string().transform((value, ctx) => {
    try {
      return normalizeServerUrl(value);
    } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  }),
  deviceId: IdSchema,
  token: DeviceTokenSecretSchema,
  workspaceRoot: z.string().min(1),
  /**
   * Slots per class. A config written before the `tool` class has no `tool` entry and gets the
   * default slot, so a paired Mac runs studio tools unless `tool` is set to 0.
   */
  concurrency: CreditsSchema.extend({
    tool: CreditsSchema.shape.tool.unwrap().default(DEFAULT_CONCURRENCY.tool),
  }),
  /**
   * The `yt-dlp` binary that downloads public competitor videos: an absolute path, or a name
   * looked up on `PATH`. Defaults to `yt-dlp`.
   */
  ytDlpPath: z.string().min(1).max(1_000).optional(),
  /**
   * The Content Machine `cm` binary that runs studio tools (`tool.run`): an absolute path, or a
   * name looked up on `PATH`. Defaults to `cm`.
   */
  cmPath: z.string().min(1).max(1_000).optional(),
  /**
   * The Content Machine workspace `cm` works in, passed to it as `CM_ROOT`. Without it, `cm` finds
   * its own workspace and the agent reads it from `cm doctor`.
   */
  cmRoot: z.string().min(1).max(1_000).optional(),
  /**
   * Prune the Content Machine library once a week while the agent is idle (`cm library prune
   * --older-than 30d --keep intel,reports --yes`): media of older items is deleted, their
   * `meta.json`, intel and reports are kept. Off unless set.
   */
  cmPrune: z.boolean().optional(),
  /**
   * Give chat turns in a studio project's conversation a shell: Bash, Read, Glob, Grep, Write and
   * Edit, working in the project's folder inside `cmRoot` with `cm` on PATH. Commands run as this
   * Mac's user. Off unless set; with it off (or without `cmRoot`) chat has no shell.
   */
  chatShell: z.boolean().optional(),
  /**
   * The second producer runtime's CLI (`codex`): an absolute path, or a name looked up on PATH.
   * Defaults to `codex` on PATH; without it the Mac does not offer that runtime.
   */
  codexPath: z.string().min(1).max(1_000).optional(),
  /**
   * Which chat model does each kind of delegated step unless the owner names one, on top of the
   * default routing (`DEFAULT_CHAT_ROUTING`) and `<agent home>/routing.json`.
   */
  routing: ChatRoutingSchema.optional(),
});
export type AgentConfig = z.output<typeof AgentConfigSchema>;

/** The config file exists but cannot be used. */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

/** Reads the config. Returns `null` when the agent has not been paired yet. */
export function loadConfig(paths: AgentPaths): AgentConfig | null {
  let text: string;
  try {
    text = readFileSync(paths.configFile, "utf8");
  } catch (error) {
    if (isNotFound(error)) {
      return null;
    }
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ConfigError(`${paths.configFile} is not valid JSON; pair the agent again`);
  }
  const result = AgentConfigSchema.safeParse(value);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join(".") || "(root)");
    throw new ConfigError(
      `${paths.configFile} is invalid (${[...new Set(fields)].join(", ")}); pair the agent again`,
    );
  }
  return result.data;
}

/** Writes the config into a private directory (0700) as a private file (0600). */
export function saveConfig(paths: AgentPaths, config: AgentConfig): void {
  const valid = AgentConfigSchema.parse(config);
  ensurePrivateDir(paths.home);
  writePrivateFileAtomic(paths.configFile, `${JSON.stringify(valid, null, 2)}\n`);
}

/** Whether the config file can be read by other users, for example after a manual copy. */
export function configIsShared(paths: AgentPaths): boolean {
  return (statSync(paths.configFile).mode & 0o777 & ~PRIVATE_FILE_MODE) !== 0;
}

// Settings that `pair` flags and `studio-agent config set` change. Everything else in the config
// (the server, the device and its token) changes only by pairing again.

/** `~` or `~/…` with the home directory; other paths unchanged. */
export function expandHome(path: string, home: string = homedir()): string {
  if (path === "~") return home;
  return path.startsWith("~/") ? join(home, path.slice(2)) : path;
}

/** `routing.<kind>`: the model one kind of delegated step goes to. */
export const ROUTING_CONFIG_KEYS = CHAT_ROUTING_KINDS.map((kind) => `routing.${kind}` as const);
type RoutingConfigKey = (typeof ROUTING_CONFIG_KEYS)[number];

/** The settings `config set` takes. */
export const CONFIG_KEYS = [
  "workspaceRoot",
  "codexPath",
  ...ROUTING_CONFIG_KEYS,
  "cmPath",
  "cmRoot",
  "cmPrune",
  "chatShell",
  "ytDlpPath",
  "concurrency.producer",
  "concurrency.render",
  "concurrency.tool",
] as const;
export type ConfigKey = (typeof CONFIG_KEYS)[number];

/** The settings `config unset` takes: the optional ones, which then fall back to their default. */
export const UNSETTABLE_CONFIG_KEYS = [
  "codexPath",
  ...ROUTING_CONFIG_KEYS,
  "cmPath",
  "cmRoot",
  "cmPrune",
  "chatShell",
  "ytDlpPath",
] as const;
export type UnsettableConfigKey = (typeof UNSETTABLE_CONFIG_KEYS)[number];

export function isConfigKey(value: string): value is ConfigKey {
  return (CONFIG_KEYS as readonly string[]).includes(value);
}

export function isUnsettableConfigKey(value: string): value is UnsettableConfigKey {
  return (UNSETTABLE_CONFIG_KEYS as readonly string[]).includes(value);
}

/** A folder setting: an absolute path once `~` is expanded. */
function folderSetting(key: string, value: string): string {
  const path = expandHome(value.trim());
  if (path.length === 0 || path.length > 1_000 || !isAbsolute(path) || path.includes("\0")) {
    throw new ConfigError(`${key} must be an absolute folder path, such as ~/Loomcast-local`);
  }
  return path;
}

/** A program setting: an absolute path once `~` is expanded, or a name looked up on PATH. */
function programSetting(key: string, value: string): string {
  const path = expandHome(value.trim());
  if (path.length === 0 || path.length > 1_000 || path.includes("\0")) {
    throw new ConfigError(`${key} must be a program path or a name on PATH`);
  }
  if (!isAbsolute(path) && /[/\\]/.test(path)) {
    throw new ConfigError(`${key} must be an absolute path or a plain name on PATH`);
  }
  return path;
}

/** The config with one setting changed. Throws a `ConfigError` for an unusable value. */
export function setConfigValue(config: AgentConfig, key: ConfigKey, value: string): AgentConfig {
  switch (key) {
    case "workspaceRoot":
    case "cmRoot":
      return { ...config, [key]: folderSetting(key, value) };
    case "cmPath":
    case "ytDlpPath":
    case "codexPath":
      return { ...config, [key]: programSetting(key, value) };
    case "cmPrune":
    case "chatShell": {
      const flag = value.trim().toLowerCase();
      if (flag !== "true" && flag !== "false") {
        throw new ConfigError(`${key} must be true or false`);
      }
      return { ...config, [key]: flag === "true" };
    }
    case "concurrency.producer":
    case "concurrency.render":
    case "concurrency.tool": {
      const slots = Number(value.trim());
      if (!/^\d+$/.test(value.trim()) || slots > 64) {
        throw new ConfigError(`${key} must be a whole number from 0 to 64`);
      }
      const concurrencyClass = key.slice("concurrency.".length) as keyof AgentConfig["concurrency"];
      return { ...config, concurrency: { ...config.concurrency, [concurrencyClass]: slots } };
    }
    default: {
      const kind = routingKindOf(key);
      const model = ChatModelIdSchema.safeParse(value.trim());
      if (!model.success) {
        throw new ConfigError(`${key} must be one of ${ChatModelIdSchema.options.join(", ")}`);
      }
      return { ...config, routing: { ...config.routing, [kind]: model.data } };
    }
  }
}

function routingKindOf(key: RoutingConfigKey): ChatRoutingKind {
  return key.slice("routing.".length) as ChatRoutingKind;
}

/** The config without an optional setting. */
export function unsetConfigValue(config: AgentConfig, key: UnsettableConfigKey): AgentConfig {
  if (key.startsWith("routing.")) {
    const { [routingKindOf(key as RoutingConfigKey)]: _gone, ...routing } = config.routing ?? {};
    const { routing: _old, ...rest } = config;
    return (Object.keys(routing).length === 0 ? rest : { ...rest, routing }) as AgentConfig;
  }
  const { [key as keyof AgentConfig]: _removed, ...rest } = config;
  return rest as AgentConfig;
}

export const REDACTED_TOKEN = `${TOKEN_PREFIXES.device}[redacted]`;

/** The config with the device token replaced, safe to print or log. */
export function redactConfig(config: AgentConfig): Omit<AgentConfig, "token"> & { token: string } {
  return { ...config, token: REDACTED_TOKEN };
}

// Secrets the agent itself uses, such as the TTS provider key. They live in
// `<state dir>/secrets.env` (mode 0600, in the 0700 state directory), never in the config, a job
// payload, a result, the outbox, the journal or a log line.

/** The secrets the CLI can set, and the variable each is stored under. */
export const SECRET_NAMES = {
  "voice-provider-key": "LOOMCAST_VOICE_PROVIDER_KEY",
} as const;
export type SecretName = keyof typeof SECRET_NAMES;

export function isSecretName(value: string): value is SecretName {
  return Object.hasOwn(SECRET_NAMES, value);
}

/** `<state dir>/secrets.env`. */
export function secretsFile(paths: AgentPaths): string {
  return join(paths.home, "secrets.env");
}

/** A secret value: one line of printable characters without spaces, at most 1,000. */
const SecretValueSchema = z
  .string()
  .trim()
  .min(1, "The value is empty")
  .max(1_000, "The value is too long")
  .regex(/^[\x21-\x7e]+$/, "The value must be one line of printable characters without spaces");

function readSecrets(paths: AgentPaths): Map<string, string> {
  let text: string;
  try {
    text = readFileSync(secretsFile(paths), "utf8");
  } catch (error) {
    if (isNotFound(error)) {
      return new Map();
    }
    throw error;
  }
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined && match[2].length > 0) {
      values.set(match[1], match[2]);
    }
  }
  return values;
}

function writeSecrets(paths: AgentPaths, values: ReadonlyMap<string, string>): void {
  ensurePrivateDir(paths.home);
  const lines = [...values].map(([name, value]) => `${name}=${value}`);
  writePrivateFileAtomic(secretsFile(paths), lines.length === 0 ? "" : `${lines.join("\n")}\n`);
}

/** Stores a secret in the private secrets file. Throws when the value is not usable. */
export function setSecret(paths: AgentPaths, name: SecretName, value: string): void {
  const parsed = SecretValueSchema.safeParse(value);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues[0]?.message ?? "The value is not usable");
  }
  const values = readSecrets(paths);
  values.set(SECRET_NAMES[name], parsed.data);
  writeSecrets(paths, values);
}

/** Removes a secret. Returns false when it was not set. */
export function unsetSecret(paths: AgentPaths, name: SecretName): boolean {
  const values = readSecrets(paths);
  if (!values.delete(SECRET_NAMES[name])) {
    return false;
  }
  writeSecrets(paths, values);
  return true;
}

/** Reads a secret, or undefined when it is not set. */
export function readSecret(paths: AgentPaths, name: SecretName): string | undefined {
  return readSecrets(paths).get(SECRET_NAMES[name]);
}
