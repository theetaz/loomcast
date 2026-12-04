import { execFile } from "node:child_process";
import { mkdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  getRunnableTool,
  isStudioSourceUrl,
  type JobType,
  type JsonObject,
  TOOL_RUN_DATA_MAX_BYTES,
  ToolIdSchema,
  type ToolRunPayload,
  type ToolRunResult,
} from "@loomcast/contracts";
import { type Handler, type HandlerRegistry, type JobContext, JobFailure } from "../handlers";
import type { Logger } from "../logger";
import { ensureWorkspaceWorkspace } from "../producer/workspace";
import { parsePayload, toJobFailure, withPlatform } from "../production/context";
import { type PlatformClient, type PlatformConnector, PlatformError } from "../production/platform";
import {
  downloadFile,
  type FetchLike,
  putFile,
  type Sleep,
  sha256OfFile,
} from "../production/upload";
import type { CmAvailability, CmProbe } from "../tools/availability";
import { CmError, type CmProgress, cmEnvironment, cmJobFailure, runCm } from "../tools/cm";
import { CollectError, type CollectedOutput, collectOutputs, runWarnings } from "../tools/collect";
import { type CmTarget, cmArgv } from "../tools/registry";
import type { HandlerDeps } from "./index";

/** `log` events a run records at most; `cm`'s own log keeps the rest on the Mac. */
export const TOOL_RUN_LOG_EVENTS = 200;

/** How long the start-up checks of `cm` may take. */
const PROBE_TIMEOUT_MS = 60_000;

export interface ToolRunOptions {
  /** The `cm` binary. */
  readonly cmPath: string;
  /** The Content Machine workspace root, resolved. */
  readonly cmRoot: string;
  /** Pass `cmRoot` to `cm` as `CM_ROOT` (set when the config names it). */
  readonly setCmRoot: boolean;
  /** `cm --version`, sent with every result. */
  readonly cmVersion: string;
  /** `~/Loomcast`: uploaded sources are downloaded below its workspace folders. */
  readonly workspaceRoot: string;
  readonly connect: PlatformConnector;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetch?: FetchLike;
  readonly sleep?: Sleep;
  /** Overrides the registry timeout of a tool, for tests. */
  readonly timeoutMs?: number;
  /**
   * The tools this agent offers. A run of a tool it no longer offers fails as `engine_missing`, and
   * a run that fails so withdraws `cm.analyze` from the next `hello`.
   */
  readonly availability?: CmAvailability;
}

/**
 * `tool.run`: runs one studio tool with `cm` and uploads what it made.
 *
 * 1. The payload is checked again against the registry (the tool's own argument schema and the
 *    target it takes). A link is checked again with `isStudioSourceUrl`. An uploaded source is
 *    downloaded through `asset.get_url` (checked against its SHA-256) into
 *    `<workspace>/studio/<studioProjectId>/sources/<assetId>/<filename>`.
 * 2. `cm` runs with a fixed argument vector (`cmArgv`). Its progress becomes `status` events and
 *    its other stderr lines `log` events at debug.
 * 3. The tool's outputs are collected by its rules and added to the run with
 *    `studio.add_artifact` (text inline, files PUT to the signed URL, then finalized). An upload
 *    that fails after `cm` succeeded fails the job as `upload_failed`, which may be retried: `cm`
 *    skips the work it has done, and the server answers an artifact it already has without asking
 *    for its bytes again.
 */
export function toolRunHandler(options: ToolRunOptions): Handler<"tool.run"> {
  return async (ctx): Promise<ToolRunResult> => {
    const payload = parsePayload(ctx);
    const tool = getRunnableTool(payload.tool);
    if (options.availability !== undefined && !options.availability.has(payload.tool)) {
      throw new JobFailure(
        "engine_missing",
        `This Mac does not offer ${payload.tool}: the breakdown engine is not set up (cm analyze setup)`,
      );
    }
    ctx.emit("status", { state: "starting" });

    const target = await resolveTarget(ctx, options, payload);
    const argv = cmArgv(payload.tool, payload.args, target, {
      intel: options.availability?.supports("cm.signature") ?? false,
    });

    let logEvents = 0;
    const onLog = (line: string): void => {
      if (logEvents >= TOOL_RUN_LOG_EVENTS) return;
      logEvents += 1;
      ctx.emit("log", { level: "debug", message: line.slice(0, 2_000) });
    };
    const onProgress = (progress: CmProgress): void => {
      ctx.emit("status", statusOf(progress));
    };

    let output: unknown;
    try {
      const result = await runCm({
        cmPath: options.cmPath,
        argv,
        ...(options.setCmRoot ? { cmRoot: options.cmRoot } : {}),
        ...(options.env === undefined ? {} : { env: options.env }),
        signal: ctx.signal,
        timeoutMs: options.timeoutMs ?? tool.timeoutMs,
        onProgress,
        onLog,
      });
      output = result.output;
    } catch (error) {
      if (!(error instanceof CmError)) throw error;
      const failure = cmJobFailure(error);
      if (failure.code === "engine_missing" && options.availability?.withdraw("cm.analyze")) {
        ctx.log.warn("the breakdown engine is missing; cm.analyze is no longer offered");
      }
      throw failure;
    }

    ctx.emit("status", { state: "collecting" });
    let collection: Awaited<ReturnType<typeof collectOutputs>>;
    try {
      collection = await collectOutputs({
        tool: payload.tool,
        output,
        cmRoot: options.cmRoot,
        target: payload.target.kind,
      });
    } catch (error) {
      if (error instanceof CollectError) {
        throw collectFailure(error);
      }
      throw error;
    }
    for (const reason of collection.skipped) {
      ctx.log.info("output left on the Mac", { reason });
    }

    ctx.emit("status", { state: "uploading", progress: 0 });
    const artifactIds = await uploadRunOutputs(ctx, options, payload, collection.outputs);
    if (collection.missing.length > 0) {
      throw missingOutputs(collection.missing, artifactIds.length);
    }
    const warnings = runWarnings(output, collection.skipped);
    return {
      summary: collection.summary,
      data: boundedData(warnings.length === 0 ? collection.data : { ...collection.data, warnings }),
      artifactIds,
      cmVersion: options.cmVersion.slice(0, 64),
    };
  };
}

/**
 * A run whose required outputs are missing. What was collected is already uploaded and stays on
 * the run; the message says how much.
 */
export function missingOutputs(missing: readonly string[], saved: number): JobFailure {
  const kept =
    saved === 0
      ? "No outputs were saved."
      : `${saved} output${saved === 1 ? " was" : "s were"} saved before it failed.`;
  return new JobFailure(
    "output_missing",
    clip(`cm did not write ${missing.join(", ")}. ${kept}`),
    false,
  );
}

/** A collection failure as a studio error kind: a missing output, or else `cm_failed`. */
export function collectFailure(error: CollectError): JobFailure {
  return new JobFailure(
    error.code === "output_missing" ? "output_missing" : "cm_failed",
    error.message,
    false,
  );
}

/** A progress line as a `status` event. */
export function statusOf(progress: CmProgress): {
  state: string;
  progress?: number;
  message?: string;
} {
  const event: { state: string; progress?: number; message?: string } = {
    state: progress.phase.slice(0, 64),
  };
  if (progress.total > 0) {
    event.progress = Math.min(1, Math.round((progress.done / progress.total) * 1000) / 1000);
  }
  if (progress.message.length > 0) {
    event.message = progress.message.slice(0, 1_000);
  }
  return event;
}

/** What `cm` runs on: the checked link, or the uploaded source downloaded to this Mac. */
async function resolveTarget(
  ctx: JobContext<"tool.run">,
  options: ToolRunOptions,
  payload: ToolRunPayload,
): Promise<CmTarget> {
  const { target } = payload;
  switch (target.kind) {
    case "none":
      return { kind: "none" };
    case "url":
      if (!isStudioSourceUrl(target.url)) {
        throw new JobFailure("invalid_payload", "Only a public post link is run");
      }
      return { kind: "url", url: target.url };
    case "asset": {
      const workspace = await ensureWorkspaceWorkspace(options.workspaceRoot, payload.workspaceId);
      const dir = join(workspace.dir, "studio", payload.studioProjectId, "sources", target.assetId);
      const path = join(dir, target.filename);
      ctx.emit("status", { state: "fetching source" });
      try {
        await withPlatform(ctx, options.connect, async (platform) => {
          const { url, asset } = await platform.getAssetUrl({ assetId: target.assetId });
          if (
            asset.kind !== "reference_media" ||
            asset.status !== "ready" ||
            asset.workspaceId !== payload.workspaceId
          ) {
            throw new JobFailure(
              "invalid_payload",
              "The source is not ready reference media of this workspace",
            );
          }
          if (await hasFile(path, asset.sha256)) {
            return;
          }
          await mkdir(dir, { recursive: true, mode: 0o700 });
          await downloadFile({
            url,
            path,
            sha256: asset.sha256,
            signal: ctx.signal,
            ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
            ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
          });
        });
      } catch (error) {
        throw toJobFailure(error, "source_download_failed");
      }
      return { kind: "file", path };
    }
  }
}

/** Whether `path` already holds the file with this SHA-256, from an earlier attempt. */
async function hasFile(path: string, sha256: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
  } catch {
    return false;
  }
  return (await sha256OfFile(path)).sha256 === sha256.toLowerCase();
}

/** How outputs reach the platform: the job token's client and the object store. */
export interface OutputTransfer {
  readonly connect: PlatformConnector;
  readonly fetch?: FetchLike;
  readonly sleep?: Sleep;
}

/** The run that outputs are added to. */
export interface OutputRun {
  readonly studioProjectId: string;
  readonly runId: string;
}

/**
 * Adds every output to the run, in order, and returns the artifact ids. A failure after the tool
 * succeeded is `upload_failed`, which may be retried.
 */
export async function uploadRunOutputs(
  ctx: JobContext<JobType>,
  options: OutputTransfer,
  payload: OutputRun,
  outputs: readonly CollectedOutput[],
): Promise<string[]> {
  try {
    return await withPlatform(ctx, options.connect, async (platform) => {
      const ids: string[] = [];
      for (const [index, output] of outputs.entries()) {
        ids.push(await uploadOne(ctx, options, platform, payload, output));
        ctx.emit("status", {
          state: "uploading",
          progress: Math.round(((index + 1) / outputs.length) * 1000) / 1000,
          message: `${index + 1} of ${outputs.length} outputs`,
        });
      }
      return ids;
    });
  } catch (error) {
    if (ctx.signal.aborted) {
      throw error;
    }
    if (error instanceof JobFailure && error.code === "missing_credentials") {
      throw error;
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new JobFailure(
      "upload_failed",
      clip(`cm finished, but its outputs could not be uploaded: ${reason}`),
      true,
    );
  }
}

async function uploadOne(
  ctx: JobContext<JobType>,
  options: OutputTransfer,
  platform: PlatformClient,
  payload: OutputRun,
  output: CollectedOutput,
): Promise<string> {
  const base = {
    studioProjectId: payload.studioProjectId,
    runId: payload.runId,
    role: output.role,
    title: output.title,
  };
  if (output.type === "text") {
    const added = await platform.addStudioArtifact({
      ...base,
      kind: output.kind,
      text: output.text,
    });
    return added.artifact.id;
  }
  const { sha256, bytes } = await sha256OfFile(output.path);
  const added = await platform.addStudioArtifact({
    ...base,
    kind: output.kind,
    upload: { filename: output.title, mime: output.mime, bytes, sha256 },
  });
  if (added.upload === null) {
    // The server already has these bytes for this artifact.
    return added.artifact.id;
  }
  const transfer = {
    upload: added.upload,
    path: output.path,
    bytes,
    signal: ctx.signal,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
  };
  await putFile(transfer);
  let finalized: Awaited<ReturnType<PlatformClient["finalizeStudioArtifact"]>>;
  try {
    finalized = await platform.finalizeStudioArtifact({ artifactId: added.artifact.id });
  } catch (error) {
    if (!(error instanceof PlatformError && error.code === "upload_missing")) throw error;
    await putFile(transfer);
    finalized = await platform.finalizeStudioArtifact({ artifactId: added.artifact.id });
  }
  if (finalized.artifact.asset !== null && finalized.artifact.asset.status !== "ready") {
    throw new Error(
      `The server did not accept ${output.title} (${finalized.artifact.asset.status})`,
    );
  }
  return finalized.artifact.id;
}

/**
 * `data` within the result's cap: long text facts go first, then everything but the counts and
 * the warnings.
 */
export function boundedData(data: JsonObject): JsonObject {
  const size = (value: JsonObject) => Buffer.byteLength(JSON.stringify(value), "utf8");
  if (size(data) <= TOOL_RUN_DATA_MAX_BYTES) return data;
  const { hook: _hook, ...rest } = data;
  if (size(rest) <= TOOL_RUN_DATA_MAX_BYTES) return rest;
  return Object.fromEntries(
    Object.entries(rest).filter(
      ([key, value]) => key === "warnings" || typeof value !== "string" || value.length <= 300,
    ),
  ) as JsonObject;
}

function clip(text: string): string {
  return text.length <= 2_000 ? text : `${text.slice(0, 1_999)}…`;
}

// ---------------------------------------------------------------- start-up

export type { CmProbe };

/** The `cm doctor` check of the breakdown engine, which `cm analyze` and the eye review need. */
const ENGINE_CHECK = "breakdown engine";

/**
 * Checks that `cm` runs and its workspace is usable: `cm doctor --offline --json` must report the
 * `workspace` check as ok (other checks may fail: they concern commands studio runs do not use).
 * Throws with the reason otherwise; the caller then leaves `tool.run` unadvertised. A failing
 * `breakdown engine` check only leaves `cm.analyze` out (`analyzeReady`). `cm tools ls --json`
 * then says which catalogue commands are built (`commands`): the research tools need
 * `RESEARCH_REQUIRED_CM_COMMANDS`.
 */
export async function probeCm(options: {
  readonly cmPath: string;
  readonly cmRoot?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly signal?: AbortSignal;
}): Promise<CmProbe> {
  const signal = options.signal ?? new AbortController().signal;
  let output: unknown;
  try {
    output = (
      await runCm({
        cmPath: options.cmPath,
        argv: ["doctor", "--offline", "--json"],
        ...(options.cmRoot === undefined ? {} : { cmRoot: options.cmRoot }),
        ...(options.env === undefined ? {} : { env: options.env }),
        signal,
        timeoutMs: PROBE_TIMEOUT_MS,
      })
    ).output;
  } catch (error) {
    // `cm doctor` exits 1 when any check fails, and still prints them all.
    if (!(error instanceof CmError) || error.kind !== "failed" || error.output === undefined) {
      throw new Error(`cm doctor did not run: ${error instanceof Error ? error.message : error}`);
    }
    output = error.output;
  }
  const checks = Array.isArray(output) ? output : [];
  const checkNamed = (name: string) =>
    checks.find(
      (check): check is { name: string; ok: unknown; detail: unknown } =>
        typeof check === "object" && check !== null && (check as { name?: unknown }).name === name,
    );
  const workspace = checkNamed("workspace");
  const engine = checkNamed(ENGINE_CHECK);
  if (workspace === undefined || workspace.ok !== true) {
    const detail = typeof workspace?.detail === "string" ? `: ${workspace.detail}` : "";
    throw new Error(`cm doctor found no usable Content Machine workspace${detail}`);
  }
  const root = options.cmRoot ?? (typeof workspace.detail === "string" ? workspace.detail : "");
  if (root.length === 0) {
    throw new Error("cm doctor did not say where its workspace is; set cmRoot in the agent config");
  }
  let cmRoot: string;
  try {
    cmRoot = await realpath(root);
  } catch {
    throw new Error(`The Content Machine workspace ${root} does not exist`);
  }
  const cmVersion = await cmVersionOf(
    options.cmPath,
    cmEnvironment(options.env ?? process.env, options.cmRoot),
  );
  return {
    cmPath: options.cmPath,
    cmRoot,
    setCmRoot: options.cmRoot !== undefined,
    cmVersion,
    analyzeReady: engine === undefined || engine.ok === true,
    commands: await cmCommandsOf({ ...options, signal }),
  };
}

/** The most catalogue commands read from `cm tools ls --json`. */
const CATALOG_COMMANDS_MAX = 300;

/**
 * The commands `cm tools ls --json` lists as built (`tools[].id` with `status: "done"`), sorted.
 * A `cm` without the catalogue, or one that fails to print it, lists none: it then simply gets no
 * research work.
 */
export async function cmCommandsOf(options: {
  readonly cmPath: string;
  readonly cmRoot?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
}): Promise<string[]> {
  let output: unknown;
  try {
    output = (
      await runCm({
        cmPath: options.cmPath,
        argv: ["tools", "ls", "--json"],
        ...(options.cmRoot === undefined ? {} : { cmRoot: options.cmRoot }),
        ...(options.env === undefined ? {} : { env: options.env }),
        signal: options.signal,
        timeoutMs: PROBE_TIMEOUT_MS,
      })
    ).output;
  } catch (error) {
    if (options.signal.aborted) throw error;
    return [];
  }
  const tools = (output as { tools?: unknown } | null)?.tools;
  if (!Array.isArray(tools)) return [];
  const commands = new Set<string>();
  for (const tool of tools) {
    const { id, status } = (tool ?? {}) as { id?: unknown; status?: unknown };
    if (status === "done" && typeof id === "string" && ToolIdSchema.safeParse(id).success) {
      commands.add(id);
    }
    if (commands.size >= CATALOG_COMMANDS_MAX) break;
  }
  return [...commands].sort();
}

/** `cm --version` ("cm version 1.4.0" → "1.4.0"), or "unknown". */
function cmVersionOf(cmPath: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmPath, ["--version"], { env, timeout: 10_000, shell: false }, (error, stdout) => {
      if (error !== null) {
        resolve("unknown");
        return;
      }
      const text = String(stdout).trim();
      const version = /version\s+(\S+)/i.exec(text)?.[1] ?? text.split(/\s+/).at(-1) ?? "";
      resolve(version.length === 0 ? "unknown" : version.slice(0, 64));
    });
  });
}

/**
 * Registers `tool.run` when `cm` passes its start-up check and records the check on the registry
 * (`registry.cm`), for `hello` and the other jobs that run `cm`. A failure throws, and
 * `createHandlers` logs the reason once and leaves the job type unadvertised.
 */
export async function installToolRun(
  registry: HandlerRegistry,
  deps: HandlerDeps,
  extra: {
    connect?: PlatformConnector;
    env?: NodeJS.ProcessEnv;
    fetch?: FetchLike;
    sleep?: Sleep;
    log?: Logger;
  } = {},
): Promise<void> {
  const probe = await probeCm({
    cmPath: deps.config.cmPath ?? "cm",
    ...(deps.config.cmRoot === undefined ? {} : { cmRoot: deps.config.cmRoot }),
    ...(extra.env === undefined ? {} : { env: extra.env }),
  });
  const connect = extra.connect ?? (await import("../production/platform")).mcpPlatformConnector();
  const { analyzeReady: _analyzeReady, commands: _commands, ...install } = probe;
  registry.cm.set(probe);
  registry.register(
    "tool.run",
    toolRunHandler({
      ...install,
      workspaceRoot: deps.config.workspaceRoot,
      connect,
      availability: registry.cm,
      ...(extra.env === undefined ? {} : { env: extra.env }),
      ...(extra.fetch === undefined ? {} : { fetch: extra.fetch }),
      ...(extra.sleep === undefined ? {} : { sleep: extra.sleep }),
    }),
  );
  (extra.log ?? deps.log).info("studio tools available", {
    cmVersion: probe.cmVersion,
    cmRoot: probe.cmRoot,
    tools: registry.cm.tools(),
  });
  if (registry.cm.researchTools().length === 0) {
    (extra.log ?? deps.log).info(
      "cm does not list cm.extract and cm.signature; research tools are not offered",
    );
  }
  if (!probe.analyzeReady) {
    (extra.log ?? deps.log).warn(
      "cm doctor found no breakdown engine; cm.analyze is not offered (run cm analyze setup)",
    );
  }
}
