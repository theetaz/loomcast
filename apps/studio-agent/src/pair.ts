import {
  ApiErrorSchema,
  type PairRequest,
  PairRequestSchema,
  PairResponseSchema,
  routes,
} from "@loomcast/contracts";
import { AGENT_VERSION, detectPlatform } from "./agent-info";
import {
  type AgentConfig,
  ConfigError,
  type ConfigKey,
  DEFAULT_CONCURRENCY,
  defaultWorkspaceRoot,
  loadConfig,
  saveConfig,
  setConfigValue,
} from "./config";
import type { AgentPaths } from "./paths";
import { normalizeServerUrl } from "./server-url";

const PAIR_TIMEOUT_MS = 15_000;

export interface PairOptions {
  /** The Loomcast server, for example `https://loomcast.example.com`. */
  readonly server: string;
  /** The pairing code shown in Settings → Devices (`XXXX-XXXX`). */
  readonly code: string;
  /** The device name shown in Settings. */
  readonly name: string;
  /** Where producer sessions and studio runs keep their files; `~` is expanded. */
  readonly workspaceRoot?: string;
  /** The `cm` binary: an absolute path or a name on PATH. */
  readonly cmPath?: string;
  /** The Content Machine workspace `cm` works in. */
  readonly cmRoot?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

/** Pairing failed; the message is safe to show and never contains the device token. */
export class PairingError extends Error {
  override readonly name = "PairingError";
}

/**
 * Exchanges a pairing code for a device token (`POST /api/bridge/pair`) and stores the result in
 * the config file. The workspace root, concurrency, `yt-dlp` and `cm` settings of an earlier
 * pairing are kept, unless `workspaceRoot`, `cmPath` or `cmRoot` set them now. Those values are
 * checked before the code is used, so a typo does not spend it.
 */
export async function pairDevice(options: PairOptions, paths: AgentPaths): Promise<AgentConfig> {
  const serverUrl = normalizeServerUrl(options.server);
  const settings = pairSettings(options);
  const request = PairRequestSchema.safeParse({
    code: options.code,
    name: options.name,
    platform: detectPlatform(),
    agentVersion: AGENT_VERSION,
  } satisfies PairRequest);
  if (!request.success) {
    const fields = request.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new PairingError(`Invalid pairing request (${fields.join("; ")})`);
  }

  const route = routes["bridge.pair"];
  const doFetch = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(new URL(route.path, serverUrl), {
      method: route.method,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(request.data),
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? PAIR_TIMEOUT_MS),
    });
  } catch (error) {
    throw new PairingError(`Could not reach ${serverUrl}: ${(error as Error).message}`);
  }

  const body = await readJson(response);
  if (!response.ok) {
    const apiError = ApiErrorSchema.safeParse(body);
    const detail = apiError.success ? apiError.data.error.message : response.statusText;
    throw new PairingError(`Pairing was refused (HTTP ${response.status}): ${detail}`);
  }
  const pair = PairResponseSchema.safeParse(body);
  if (!pair.success) {
    throw new PairingError("The server sent an unexpected pairing response");
  }

  const previous = loadPreviousConfig(paths);
  let config: AgentConfig = {
    serverUrl,
    deviceId: pair.data.deviceId,
    token: pair.data.token,
    workspaceRoot: previous?.workspaceRoot ?? defaultWorkspaceRoot(),
    concurrency: previous?.concurrency ?? DEFAULT_CONCURRENCY,
    ...(previous?.ytDlpPath === undefined ? {} : { ytDlpPath: previous.ytDlpPath }),
    ...(previous?.cmPath === undefined ? {} : { cmPath: previous.cmPath }),
    ...(previous?.cmRoot === undefined ? {} : { cmRoot: previous.cmRoot }),
  };
  for (const [key, value] of settings) {
    config = setConfigValue(config, key, value);
  }
  saveConfig(paths, config);
  return config;
}

/** The settings given with `pair`, checked up front. */
function pairSettings(options: PairOptions): [ConfigKey, string][] {
  const settings: [ConfigKey, string][] = [];
  if (options.workspaceRoot !== undefined) settings.push(["workspaceRoot", options.workspaceRoot]);
  if (options.cmPath !== undefined) settings.push(["cmPath", options.cmPath]);
  if (options.cmRoot !== undefined) settings.push(["cmRoot", options.cmRoot]);
  // A throwaway config, only to run the same checks `config set` runs.
  let probe = { concurrency: DEFAULT_CONCURRENCY } as AgentConfig;
  for (const [key, value] of settings) {
    try {
      probe = setConfigValue(probe, key, value);
    } catch (error) {
      throw new PairingError((error as Error).message);
    }
  }
  return settings;
}

/**
 * Whether a pairing would share the production agent's default workspace root with a local
 * server, whose workspace ids differ.
 */
export function sharesDefaultWorkspace(config: AgentConfig): boolean {
  const host = new URL(config.serverUrl).hostname;
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  return loopback && config.workspaceRoot === defaultWorkspaceRoot();
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/** An unreadable earlier config is replaced, so pairing is also the way to repair it. */
function loadPreviousConfig(paths: AgentPaths): AgentConfig | null {
  try {
    return loadConfig(paths);
  } catch (error) {
    if (error instanceof ConfigError) {
      return null;
    }
    throw error;
  }
}
