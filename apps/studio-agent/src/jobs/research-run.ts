import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  type JobType,
  type JsonObject,
  type PostIntel,
  RESEARCH_FRAME_LIMITS,
  type ResearchRunPayload,
  type ResearchRunResult,
  type ResearchTool,
  researchToolRegistry,
  STUDIO_LIMITS,
  type StudioRunWarning,
  TOOL_RUN_DATA_MAX_BYTES,
} from "@loomcast/contracts";
import { type Handler, type HandlerRegistry, type JobContext, JobFailure } from "../handlers";
import type { Logger } from "../logger";
import { parsePayload, withPlatform } from "../production/context";
import { type PlatformClient, type PlatformConnector, PlatformError } from "../production/platform";
import { type FetchLike, putFile, type Sleep, sha256OfFile } from "../production/upload";
import { IntelError, intelFromCm, intelSource, platformOfUrl } from "../research/intel-from-cm";
import { ListingError, listingFromCm } from "../research/listing-from-cm";
import { webpFileSize } from "../research/webp";
import type { CmAvailability } from "../tools/availability";
import { type CleanupResult, cleanupItem, findItemOfUrl } from "../tools/cleanup";
import { CmError, type CmProgress, cmJobFailure, runCm } from "../tools/cm";
import { cmWarnings } from "../tools/collect";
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
 * - `cm.extract` extracts one post (`extract --cleanup=all`), sends its `PostIntel` with
 *   `research.ingest_intel`, then its two WebP frames: `research.put_frames` for the cover, then
 *   the sprite, a PUT of each to the signed URL, and one `research.finalize_frames`. The server
 *   answers bytes it already has without asking for them again, so a requeued job uploads nothing
 *   twice. Over the workspace's frames budget the sprite is refused and the task still succeeds,
 *   with the warning `sprite_skipped`. Afterwards, whatever happened, the post's item folder is
 *   emptied down to `meta.json` and `intel/` (`cleanup.ts`).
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
    ctx.emit("status", { state: "starting" });
    let argv: string[];
    try {
      argv = researchArgv(payload.tool, payload.args, payload.target);
    } catch (error) {
      if (error instanceof ToolArgsError) throw new JobFailure("invalid_payload", error.message);
      throw error;
    }

    const outcome =
      payload.tool === "cm.research.page"
        ? await listPage(
            ctx,
            options,
            payload,
            await runResearchCm(ctx, options, payload.tool, argv),
          )
        : await extractAndClean(ctx, options, payload, argv);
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
 * `cm.extract`, then the item folder emptied down to `meta.json` and `intel/`, whether the
 * extraction succeeded, failed or was cancelled. The folder is the one cm reported, or else the
 * one of the link's post id. When media is still there afterwards, a job that had succeeded fails
 * as `cleanup_failed` (never retried; the intel and frames it sent are kept); a job that had
 * already failed keeps its own error.
 */
async function extractAndClean(
  ctx: JobContext<"research.run">,
  options: ResearchRunOptions,
  payload: ResearchRunPayload,
  argv: readonly string[],
): Promise<Outcome> {
  let reported: string | null = null;
  let outcome: Outcome | null = null;
  let failure: { error: unknown } | null = null;
  try {
    const output = await runResearchCm(ctx, options, payload.tool, argv);
    reported = itemDirOf(record(record(output).item).dir);
    outcome = await extractPost(ctx, options, payload, output);
  } catch (error) {
    failure = { error };
  }

  let cleaned: CleanupResult | null = null;
  try {
    const url = payload.target.kind === "url" ? payload.target.url : null;
    const platform = url === null ? null : platformOfUrl(url);
    const item =
      reported ??
      (url === null || platform === null
        ? null
        : await findItemOfUrl(options.cmRoot, platform, url));
    cleaned = item === null ? null : await cleanupItem(options.cmRoot, item);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (failure !== null) {
      ctx.log.warn("the downloaded media could not be deleted", { error: reason });
      throw failure.error;
    }
    throw new JobFailure(
      "cleanup_failed",
      clip(`The post's intel was stored, but its downloaded media could not be deleted: ${reason}`),
      false,
    );
  }
  if (failure !== null) throw failure.error;
  if (outcome === null) throw new Error("The extraction ended without an outcome");

  // cm's own cleanup may have failed; the agent's passed, so its warning no longer holds.
  const warnings = outcome.warnings.filter((warning) => warning.code !== "cleanup_failed");
  if (cleaned?.busy === true) {
    warnings.push({
      code: "cleanup_skipped",
      message:
        "Another run is using this post on the Mac, so its media is left for the weekly prune.",
    });
  }
  return {
    ...outcome,
    data: { ...outcome.data, mediaRemoved: cleaned?.removed.length ?? 0 },
    warnings,
  };
}

/** One WebP frame of an extraction, checked and ready to upload. */
interface FrameFile {
  readonly frame: "cover" | "sprite";
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
}

/** `cm.extract`: the intel, then the cover and the sprite. */
async function extractPost(
  ctx: JobContext<"research.run">,
  options: ResearchRunOptions,
  payload: ResearchRunPayload,
  output: unknown,
): Promise<Outcome> {
  const { target } = payload;
  if (target.kind !== "url") {
    throw new JobFailure("invalid_payload", "cm.extract runs on a post link");
  }
  const result = record(output);
  const item = record(result.item);
  const warnings: StudioRunWarning[] = cmWarnings(output);
  let intel: PostIntel;
  try {
    intel = intelFromCm(result.intel, {
      source: intelSource(target.url, item),
      warnings,
      cmVersion: options.cmVersion,
    });
  } catch (error) {
    if (error instanceof IntelError) throw new JobFailure("cm_failed", error.message);
    throw error;
  }
  const files = record(result.files);
  const frames: FrameFile[] = [];
  for (const frame of ["cover", "sprite"] as const) {
    const file = await frameFile(options.cmRoot, frame, files[frame], warnings);
    if (file !== null) frames.push(file);
  }

  ctx.emit("status", { state: "sending intel" });
  const sent = await sendToPlatform(ctx, options.connect, async (platform) => {
    const stored = await platform.ingestResearchIntel({ taskId: payload.taskId, intel });
    ctx.emit("status", { state: "uploading frames", progress: 0 });
    const assetIds = await uploadFrames(ctx, options, platform, payload.taskId, frames, warnings);
    return { stored, assetIds };
  });

  const shots = intel.shots.length;
  const stored = sent.assetIds.length;
  const parts = [
    intel.depth === "full" ? `${shots} shot${shots === 1 ? "" : "s"}` : "measured only",
    `${stored} frame${stored === 1 ? "" : "s"} stored`,
  ];
  const cmItem = itemDirOf(item.dir);
  return {
    summary: `Extracted the post at ${intel.depth} depth: ${parts.join(", ")}.`,
    data: {
      videoId: sent.stored.videoId,
      intelWritten: sent.stored.written,
      depth: intel.depth,
      shots,
      frames: stored,
      durationMs: Math.round(intel.durationS * 1000),
      ...(cmItem === null ? {} : { cmItem }),
    },
    warnings,
  };
}

/** A frame cm wrote, checked: inside the library, a WebP file within the frame's cap. */
async function frameFile(
  cmRoot: string,
  frame: "cover" | "sprite",
  reported: unknown,
  warnings: StudioRunWarning[],
): Promise<FrameFile | null> {
  const cap =
    frame === "cover" ? RESEARCH_FRAME_LIMITS.coverBytes : RESEARCH_FRAME_LIMITS.spriteBytes;
  const skip = (message: string): null => {
    warnings.push({ code: `${frame}_skipped`, message });
    return null;
  };
  if (typeof reported !== "string" || reported.length === 0) {
    return skip(`cm did not write the ${frame}.`);
  }
  const path = await libraryFile(cmRoot, reported);
  if (path === null) {
    return skip(`cm did not write the ${frame}.`);
  }
  const { sha256, bytes } = await sha256OfFile(path);
  if (bytes === 0 || bytes > cap) {
    return skip(`The ${frame} is ${bytes} bytes; at most ${cap} are stored.`);
  }
  const size = await webpFileSize(path);
  if (size === null || size.width > 4_096 || size.height > 4_096 || size.width < 1) {
    return skip(`The ${frame} is not a WebP image the server takes.`);
  }
  return { frame, path, bytes, sha256, width: size.width, height: size.height };
}

/**
 * The real path of a file cm reported, when it is a regular file below `<cmRoot>/library`; null
 * when it is not there. A file that resolves outside the library (a symlink out of it) fails the
 * job: nothing outside the library is ever uploaded.
 */
async function libraryFile(cmRoot: string, reported: string): Promise<string | null> {
  const library = await realpath(join(cmRoot, "library"));
  let real: string;
  try {
    real = await realpath(isAbsolute(reported) ? reported : join(cmRoot, reported));
  } catch {
    return null;
  }
  if (!isInside(library, real)) {
    throw new JobFailure(
      "cm_failed",
      "cm reported a frame outside the Content Machine library; it was not uploaded",
    );
  }
  return (await lstat(real)).isFile() ? real : null;
}

export function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** The item folder cm reported, relative to its workspace, or null when unusable. */
export function itemDirOf(dir: unknown): string | null {
  if (
    typeof dir !== "string" ||
    dir.length === 0 ||
    dir.length > STUDIO_LIMITS.localPath ||
    isAbsolute(dir) ||
    dir.split(/[\\/]/).includes("..") ||
    !dir.startsWith("library/")
  ) {
    return null;
  }
  return dir;
}

/** Whether a platform error is the sprite refused for the workspace's frames budget. */
function overFramesBudget(error: unknown): boolean {
  return (
    error instanceof PlatformError &&
    (error.code === "frames_budget" ||
      (error.code === "conflict" && error.message.includes("frames_budget")))
  );
}

/**
 * Starts each frame's upload, PUTs the bytes the server does not have yet and finalizes them
 * together. Returns the stored frames' asset ids. A finalize that finds an upload missing PUTs
 * again once.
 */
async function uploadFrames(
  ctx: JobContext<"research.run">,
  options: ResearchRunOptions,
  platform: PlatformClient,
  taskId: string,
  frames: readonly FrameFile[],
  warnings: StudioRunWarning[],
): Promise<string[]> {
  const started: { assetId: string; transfer: Parameters<typeof putFile>[0] | null }[] = [];
  for (const file of frames) {
    let answer: Awaited<ReturnType<PlatformClient["putResearchFrame"]>>;
    try {
      answer = await platform.putResearchFrame({
        taskId,
        frame: file.frame,
        mime: "image/webp",
        bytes: file.bytes,
        sha256: file.sha256,
        width: file.width,
        height: file.height,
      });
    } catch (error) {
      if (file.frame === "sprite" && overFramesBudget(error)) {
        warnings.push({
          code: "sprite_skipped",
          message:
            "The workspace's frames budget is used up, so the keyframe sprite was not stored.",
        });
        continue;
      }
      throw error;
    }
    const transfer =
      answer.upload === null
        ? null
        : {
            upload: answer.upload,
            path: file.path,
            bytes: file.bytes,
            signal: ctx.signal,
            ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
            ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
          };
    if (transfer !== null) await putFile(transfer);
    started.push({ assetId: answer.assetId, transfer });
    ctx.emit("status", {
      state: "uploading frames",
      progress: Math.round((started.length / frames.length) * 1000) / 1000,
    });
  }
  if (started.length === 0) return [];
  const assetIds = started.map((frame) => frame.assetId);
  let finalized: Awaited<ReturnType<PlatformClient["finalizeResearchFrames"]>>;
  try {
    finalized = await platform.finalizeResearchFrames({ taskId, assetIds });
  } catch (error) {
    if (!(error instanceof PlatformError && error.code === "upload_missing")) throw error;
    for (const frame of started) {
      if (frame.transfer !== null) await putFile(frame.transfer);
    }
    finalized = await platform.finalizeResearchFrames({ taskId, assetIds });
  }
  const refused = finalized.frames.filter((frame) => frame.status !== "ready");
  if (refused.length > 0) {
    throw new Error(
      `the server did not accept the ${refused.map((frame) => frame.frame).join(" and ")}`,
    );
  }
  return assetIds;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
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
