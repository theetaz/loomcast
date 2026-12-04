import {
  type JobType,
  type JsonObject,
  type ResearchRunPayload,
  type ResearchRunResult,
  type ResearchTool,
  researchToolRegistry,
  type StudioRunWarning,
  TOOL_RUN_DATA_MAX_BYTES,
} from "@loomcast/contracts";
import { type Handler, type HandlerRegistry, type JobContext, JobFailure } from "../handlers";
import type { Logger } from "../logger";
import { parsePayload, withPlatform } from "../production/context";
import { type PlatformClient, type PlatformConnector, PlatformError } from "../production/platform";
import type { FetchLike, Sleep } from "../production/upload";
import { ListingError, listingFromCm } from "../research/listing-from-cm";
import type { CmAvailability } from "../tools/availability";
import { CmError, type CmProgress, cmJobFailure, runCm } from "../tools/cm";
import { ToolArgsError } from "../tools/registry";
import { researchArgv } from "../tools/research-registry";
import type { HandlerDeps } from "./index";
import { statusOf, TOOL_RUN_LOG_EVENTS } from "./tool-run";

export interface ResearchRunOptions {
  /** The `cm` binary. */
  readonly cmPath: string;
  /** The Content Machine workspace root, resolved. */
  readonly cmRoot: string;
  /** Pass `cmRoot` to `cm` as `CM_ROOT` (set when the config names it). */
  readonly setCmRoot: boolean;
  /** `cm --version`, sent with every result. */
  readonly cmVersion: string;
  readonly connect: PlatformConnector;
  /** The tools this agent offers; a job for one it does not offer fails as `engine_missing`. */
  readonly availability: CmAvailability;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetch?: FetchLike;
  readonly sleep?: Sleep;
  /** Overrides the registry timeout of a tool, for tests. */
  readonly timeoutMs?: number;
}

/** What one research tool did, before the result is bounded. */
interface Outcome {
  readonly summary: string;
  readonly data: JsonObject;
  readonly warnings: StudioRunWarning[];
}

/**
 * `research.run`: runs one research tool with `cm` for a research task and sends what it found to
 * the platform with the job token (spec 6b).
 *
 * - `cm.research.page` lists a page (`research page --pipeline list`, downloading nothing) and
 *   sends the `ProfileListing` in one `research.ingest_listing` call.
 *
 * The argument vector is fixed (`researchArgv`): the tool's checked flags, then `--` and a target
 * the agent checked itself (a profile URL it built from the stored handle, or a public post link).
 * `cm`'s progress becomes `status` events and its error envelope the job's error kind
 * (`cmJobFailure`), so the server retries a task by its kind as it retries a studio run.
 */
export function researchRunHandler(options: ResearchRunOptions): Handler<"research.run"> {
  return async (ctx): Promise<ResearchRunResult> => {
    const payload = parsePayload(ctx);
    if (!options.availability.has(payload.tool)) {
      throw new JobFailure(
        "engine_missing",
        `This Mac does not offer ${payload.tool}: its cm lacks the research commands`,
      );
    }
    if (payload.tool !== "cm.research.page") {
      throw new JobFailure("invalid_payload", `This agent does not run ${payload.tool} yet`);
    }
    ctx.emit("status", { state: "starting" });
    let argv: string[];
    try {
      argv = researchArgv(payload.tool, payload.args, payload.target);
    } catch (error) {
      if (error instanceof ToolArgsError) throw new JobFailure("invalid_payload", error.message);
      throw error;
    }

    const output = await runResearchCm(ctx, options, payload.tool, argv);
    const outcome = await listPage(ctx, options, payload, output);
    return {
      summary: outcome.summary,
      data: boundedResearchData(outcome.data),
      cmVersion: options.cmVersion.slice(0, 64),
      warnings: outcome.warnings.slice(0, 50),
    };
  };
}

/** Runs `cm` for one research tool and returns its JSON output; a failure is the job's error. */
async function runResearchCm(
  ctx: JobContext<"research.run">,
  options: ResearchRunOptions,
  tool: ResearchTool,
  argv: readonly string[],
): Promise<unknown> {
  let logEvents = 0;
  const onLog = (line: string): void => {
    if (logEvents >= TOOL_RUN_LOG_EVENTS) return;
    logEvents += 1;
    ctx.emit("log", { level: "debug", message: line.slice(0, 2_000) });
  };
  const onProgress = (progress: CmProgress): void => {
    ctx.emit("status", statusOf(progress));
  };
  try {
    const result = await runCm({
      cmPath: options.cmPath,
      argv,
      ...(options.setCmRoot ? { cmRoot: options.cmRoot } : {}),
      ...(options.env === undefined ? {} : { env: options.env }),
      signal: ctx.signal,
      timeoutMs: options.timeoutMs ?? researchToolRegistry[tool].timeoutMs,
      onProgress,
      onLog,
    });
    return result.output;
  } catch (error) {
    if (!(error instanceof CmError)) throw error;
    const failure = cmJobFailure(error);
    if (failure.code === "engine_missing" && options.availability.withdraw(tool)) {
      ctx.log.warn(`${tool} is missing an engine on this Mac; it is no longer offered`);
    }
    throw failure;
  }
}

/** `cm.research.page`: the listing, checked and sent in one call. */
async function listPage(
  ctx: JobContext<"research.run">,
  options: ResearchRunOptions,
  payload: ResearchRunPayload,
  output: unknown,
): Promise<Outcome> {
  const { target } = payload;
  if (target.kind !== "profile") {
    throw new JobFailure("invalid_payload", "cm.research.page runs on a profile");
  }
  let mapped: ReturnType<typeof listingFromCm>;
  try {
    mapped = listingFromCm(output, target);
  } catch (error) {
    if (error instanceof ListingError) throw new JobFailure("cm_failed", error.message);
    throw error;
  }
  const { listing } = mapped;
  ctx.emit("status", { state: "sending listing" });
  const stored = await sendToPlatform(ctx, options.connect, (platform) =>
    platform.ingestResearchListing({ taskId: payload.taskId, listing }),
  );
  const posts = listing.listed.length;
  return {
    summary: `Listed ${posts} post${posts === 1 ? "" : "s"} of @${listing.profile.handle} on ${target.platform}.`,
    data: {
      posts,
      created: stored.created,
      updated: stored.updated,
      snapshots: stored.snapshots,
      queuedExtractions: stored.queuedExtractions,
      ...(listing.profile.strategy === null ? {} : { strategy: listing.profile.strategy }),
      limits: listing.profile.limits,
    },
    warnings: mapped.warnings,
  };
}

/**
 * Runs platform calls with the job token. A refusal or an unreachable platform after `cm`
 * succeeded is `upload_failed`; it is requeued only when trying again may help (an unreachable
 * or busy server), never for a refusal such as a task that already ended.
 */
export async function sendToPlatform<T>(
  ctx: JobContext<JobType>,
  connect: PlatformConnector,
  work: (platform: PlatformClient) => Promise<T>,
): Promise<T> {
  try {
    return await withPlatform(ctx, connect, work);
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    if (error instanceof JobFailure) throw error;
    if (error instanceof PlatformError) {
      throw new JobFailure(
        "upload_failed",
        clip(`cm finished, but the platform did not take its results: ${error.message}`),
        error.retryable,
      );
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new JobFailure(
      "upload_failed",
      clip(`cm finished, but its results could not be sent: ${reason}`),
      true,
    );
  }
}

/** `data` within the result's cap: long lists go first. */
export function boundedResearchData(data: JsonObject): JsonObject {
  const size = (value: JsonObject) => Buffer.byteLength(JSON.stringify(value), "utf8");
  if (size(data) <= TOOL_RUN_DATA_MAX_BYTES) return data;
  return Object.fromEntries(
    Object.entries(data).filter(([, value]) => !Array.isArray(value) && typeof value !== "object"),
  ) as JsonObject;
}

function clip(text: string): string {
  return text.length <= 2_000 ? text : `${text.slice(0, 1_999)}…`;
}

// ---------------------------------------------------------------- start-up

/**
 * Registers `research.run` when `tool.run` found a working `cm` that lists the research commands
 * (`registry.cm`, filled in by `installToolRun`). Otherwise it throws, and `createHandlers` logs
 * the reason once and leaves the job type unadvertised: an older `cm` never receives research
 * work.
 */
export async function installResearchRun(
  registry: HandlerRegistry,
  deps: HandlerDeps,
  extra: {
    connect?: PlatformConnector;
    env?: NodeJS.ProcessEnv;
    fetch?: FetchLike;
    sleep?: Sleep;
    log?: Logger;
    timeoutMs?: number;
  } = {},
): Promise<void> {
  const probe = registry.cm.probe();
  if (probe === null) {
    throw new Error("cm is not available on this Mac");
  }
  if (registry.cm.researchTools().length === 0) {
    throw new Error("cm does not list cm.extract and cm.signature as built");
  }
  const connect = extra.connect ?? (await import("../production/platform")).mcpPlatformConnector();
  registry.register(
    "research.run",
    researchRunHandler({
      cmPath: probe.cmPath,
      cmRoot: probe.cmRoot,
      setCmRoot: probe.setCmRoot,
      cmVersion: probe.cmVersion,
      connect,
      availability: registry.cm,
      ...(extra.env === undefined ? {} : { env: extra.env }),
      ...(extra.fetch === undefined ? {} : { fetch: extra.fetch }),
      ...(extra.sleep === undefined ? {} : { sleep: extra.sleep }),
      ...(extra.timeoutMs === undefined ? {} : { timeoutMs: extra.timeoutMs }),
    }),
  );
  (extra.log ?? deps.log).info("research tools available", {
    tools: registry.cm.researchTools(),
  });
}
