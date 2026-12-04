import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  type AssetMimeType,
  type JsonObject,
  type RunnableTool,
  STUDIO_LIMITS,
  type StudioRunWarning,
} from "@loomcast/contracts";
import { IntelError, intelFromCm, intelSource } from "../research/intel-from-cm";
import { IMAGE_MAX_BYTES, type OutputBase, type OutputRule, TOOL_OUTPUTS } from "./registry";

// Picks up a finished run's outputs: only the files the tool's rules name, only below the
// workspace's `library/` (or the run's own folder), after `realpath`, so a symlink cannot reach
// anything else, and within the caps.

/** A text output, sent inline. */
export interface TextOutput {
  readonly type: "text";
  readonly role: string;
  readonly kind: "document" | "data";
  readonly title: string;
  readonly text: string;
}

/** A file output, uploaded as a `studio` asset. */
export interface FileOutput {
  readonly type: "file";
  readonly role: string;
  readonly kind: "image" | "video";
  readonly title: string;
  readonly path: string;
  readonly mime: AssetMimeType;
  readonly bytes: number;
}

export type CollectedOutput = TextOutput | FileOutput;

export interface CollectInput {
  readonly tool: RunnableTool;
  /** `cm`'s JSON result. */
  readonly output: unknown;
  /** The Content Machine workspace root. */
  readonly cmRoot: string;
  /** What the run was on: media is uploaded for a link only. */
  readonly target: "url" | "asset" | "none";
  /** Other folders outputs may be in, such as the run's temporary folder. */
  readonly extraRoots?: readonly string[];
}

export interface Collection {
  readonly outputs: readonly CollectedOutput[];
  /** Small facts for the run and its source. */
  readonly data: JsonObject;
  readonly summary: string;
  /** Files named by the rules but left out, with the reason. */
  readonly skipped: readonly string[];
  /**
   * Required files that are not there. The other outputs are still collected, so a run can upload
   * what it has and then fail as `output_missing`.
   */
  readonly missing: readonly string[];
}

/** The outputs cannot be collected: a required file is missing or lies outside the roots. */
export class CollectError extends Error {
  override readonly name = "CollectError";
  readonly code: "output_missing" | "output_outside_root" | "cm_output_invalid";

  constructor(code: CollectError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

const MIME_BY_EXTENSION: Readonly<Record<string, AssetMimeType>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

/** At most `max` items, evenly spread from first to last, in order. */
export function spread<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  if (max <= 0) return [];
  if (max === 1) return items.slice(0, 1);
  return Array.from(
    { length: max },
    (_, index) => items[Math.round((index * (items.length - 1)) / (max - 1))] as T,
  );
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** The folders outputs may come from, resolved. */
async function allowedRoots(input: CollectInput): Promise<string[]> {
  const roots: string[] = [];
  for (const root of [join(input.cmRoot, "library"), ...(input.extraRoots ?? [])]) {
    try {
      roots.push(await realpath(root));
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  return roots;
}

/** The item folder `cm` reported, relative to its workspace (`library/<platform>/<handle>/<id>`). */
export function reportedItemDir(tool: RunnableTool, output: unknown): string {
  const record = (value: unknown): Record<string, unknown> | null =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  let item: Record<string, unknown> | null;
  if (tool === "cm.download") {
    const results = Array.isArray(output) ? output.map(record) : [];
    item = record(results.find((result) => result?.ok === true)?.item);
  } else {
    item = record(record(output)?.item);
  }
  const dir = item?.dir;
  if (
    typeof dir !== "string" ||
    dir.length === 0 ||
    dir.length > STUDIO_LIMITS.localPath ||
    isAbsolute(dir) ||
    dir.split(/[\\/]/).includes("..")
  ) {
    throw new CollectError("cm_output_invalid", "cm did not report the item's folder");
  }
  return dir.replaceAll("\\", "/");
}

/**
 * The real path of `name` below `base` when it exists as a regular file inside one of `roots`;
 * null when it does not exist. A file that resolves outside the roots fails the run.
 */
async function resolveFile(
  roots: readonly string[],
  base: string,
  name: string,
): Promise<string | null> {
  let real: string;
  try {
    real = await realpath(join(base, name));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  if (!roots.some((root) => isInside(root, real))) {
    throw new CollectError(
      "output_outside_root",
      `${name} resolves outside the Content Machine library and was not collected`,
    );
  }
  const info = await lstat(real);
  return info.isFile() ? real : null;
}

/** Seconds as `m:ss.s`. */
function clock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${(safe - minutes * 60).toFixed(1).padStart(4, "0")}`;
}

/** `transcript.json` as timed plain text, one segment a line; null when it holds no speech. */
export function renderTranscript(json: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  const segments = (value as { segments?: unknown } | null)?.segments;
  if (!Array.isArray(segments)) return null;
  const lines: string[] = [];
  for (const segment of segments) {
    const { start, end, text } = (segment ?? {}) as {
      start?: unknown;
      end?: unknown;
      text?: unknown;
    };
    if (typeof text !== "string" || text.trim().length === 0) continue;
    lines.push(`[${clock(Number(start))} - ${clock(Number(end))}] ${text.trim()}`);
  }
  return lines.length === 0 ? null : `${lines.join("\n")}\n`;
}

/**
 * cm's `intel.json` as `PostIntel` v1 JSON (`intelFromCm`), for the post `meta.json` names, or
 * the reason it cannot be: the server stores the analysis as research only when it parses.
 */
export function renderIntel(
  json: string,
  meta: Record<string, unknown> | null,
  warnings: readonly StudioRunWarning[],
): string | { reason: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { reason: "not JSON" };
  }
  const url = typeof meta?.url === "string" ? meta.url : "";
  if (url.length === 0) {
    return { reason: "the post's link is unknown, so it is not research" };
  }
  try {
    const intel = intelFromCm(raw, {
      source: intelSource(url, meta),
      warnings,
      cmVersion: "unknown",
    });
    return `${JSON.stringify(intel, null, 2)}\n`;
  } catch (error) {
    if (error instanceof IntelError) return { reason: error.message };
    throw error;
  }
}

function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** Collects the outputs of one finished run, by the tool's rules. */
export async function collectOutputs(input: CollectInput): Promise<Collection> {
  const roots = await allowedRoots(input);
  if (roots.length === 0) {
    throw new CollectError("output_missing", "The Content Machine library folder does not exist");
  }
  const itemRel = reportedItemDir(input.tool, input.output);
  const itemDir = resolve(input.cmRoot, itemRel);
  const bases: Record<OutputBase, string> = { item: itemDir, analysis: join(itemDir, "analysis") };
  const outputs: CollectedOutput[] = [];
  const skipped: string[] = [];
  const missing: string[] = [];
  const meta = await readJsonFile(roots, itemDir, "meta.json");

  for (const rule of TOOL_OUTPUTS[input.tool]) {
    outputs.push(...(await collectRule(rule, { input, roots, bases, meta, skipped, missing })));
  }
  const data = factsFor(input.tool, input.output, meta, itemRel, outputs);
  return { outputs, data, summary: summaryFor(input.tool, data, outputs), skipped, missing };
}

/** The longest warning message kept, as `StudioRunWarning` allows. */
const WARNING_MESSAGE_MAX = 300;

/**
 * The warnings `cm` listed (`warnings: [{code, message}]`): optional steps that failed while the
 * required outputs were written. Malformed entries are dropped; at most `STUDIO_LIMITS.warnings`.
 */
export function cmWarnings(output: unknown): StudioRunWarning[] {
  const list = (obj(output) as { warnings?: unknown }).warnings;
  if (!Array.isArray(list)) return [];
  const warnings: StudioRunWarning[] = [];
  for (const entry of list) {
    const { code, message } = obj(entry);
    if (typeof code !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(code)) continue;
    warnings.push({
      code,
      message: typeof message === "string" ? clipText(message.trim(), WARNING_MESSAGE_MAX) : "",
    });
    if (warnings.length >= STUDIO_LIMITS.warnings) break;
  }
  return warnings;
}

/**
 * A run's warnings: `cm`'s own, then one `output_skipped` for each output left on the Mac. At most
 * `STUDIO_LIMITS.warnings`.
 */
export function runWarnings(output: unknown, skipped: readonly string[]): StudioRunWarning[] {
  const warnings = [
    ...cmWarnings(output),
    ...skipped.map((reason) => ({
      code: "output_skipped",
      message: clipText(reason, WARNING_MESSAGE_MAX),
    })),
  ];
  return warnings.slice(0, STUDIO_LIMITS.warnings);
}

function clipText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

interface RuleContext {
  readonly input: CollectInput;
  readonly roots: readonly string[];
  readonly bases: Record<OutputBase, string>;
  readonly meta: Record<string, unknown> | null;
  readonly skipped: string[];
  readonly missing: string[];
}

async function collectRule(rule: OutputRule, ctx: RuleContext): Promise<CollectedOutput[]> {
  const { roots, bases, skipped } = ctx;
  switch (rule.type) {
    case "text": {
      const path = await resolveFile(roots, bases[rule.base], rule.file);
      if (path === null) {
        if (rule.required) {
          ctx.missing.push(rule.file);
        }
        return [];
      }
      const raw = await readFile(path, "utf8");
      let text: string | null = raw;
      if (rule.render === "transcript") {
        text = renderTranscript(raw);
      } else if (rule.render === "intel") {
        const rendered = renderIntel(raw, ctx.meta, cmWarnings(ctx.input.output));
        if (typeof rendered !== "string") {
          skipped.push(`${rule.file}: ${rendered.reason}`);
          return [];
        }
        text = rendered;
      }
      if (text === null || text.trim().length === 0) {
        return [];
      }
      if (utf8Bytes(text) > STUDIO_LIMITS.artifactText) {
        skipped.push(`${rule.file}: larger than ${STUDIO_LIMITS.artifactText / 1024} KiB`);
        return [];
      }
      return [
        { type: "text", role: rule.role, kind: rule.kind, title: rule.title ?? rule.file, text },
      ];
    }
    case "image": {
      const file = await imageFile(roots, bases[rule.base], rule.file, rule.role, skipped);
      return file === null ? [] : [file];
    }
    case "images": {
      const folder = join(bases[rule.base], rule.folder);
      let names: string[];
      try {
        names = (await readdir(folder)).filter((name) => rule.pattern.test(name)).sort();
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
      const files: FileOutput[] = [];
      for (const name of spread(names, rule.max)) {
        const file = await imageFile(roots, folder, name, rule.role, skipped);
        if (file !== null) files.push(file);
      }
      return files;
    }
    case "media": {
      if (ctx.input.target !== "url") return [];
      const media = ctx.meta?.media;
      const files: FileOutput[] = [];
      for (const name of Array.isArray(media) ? media : []) {
        if (typeof name !== "string" || name.includes("/") || name.includes("\\")) continue;
        const mime = MIME_BY_EXTENSION[extname(name).toLowerCase()];
        if (mime === undefined || !mime.startsWith("video/")) continue;
        const path = await resolveFile(roots, bases.item, name);
        if (path === null) continue;
        const { size } = await stat(path);
        if (size > rule.maxBytes) {
          skipped.push(`${name}: larger than ${rule.maxBytes / (1024 * 1024)} MB`);
          continue;
        }
        files.push({
          type: "file",
          role: rule.role,
          kind: "video",
          title: name,
          path,
          mime,
          bytes: size,
        });
      }
      return files;
    }
  }
}

async function imageFile(
  roots: readonly string[],
  base: string,
  name: string,
  role: string,
  skipped: string[],
): Promise<FileOutput | null> {
  const mime = MIME_BY_EXTENSION[extname(name).toLowerCase()];
  if (mime === undefined || !mime.startsWith("image/")) return null;
  const path = await resolveFile(roots, base, name);
  if (path === null) return null;
  const { size } = await stat(path);
  if (size === 0) return null;
  if (size > IMAGE_MAX_BYTES) {
    skipped.push(`${name}: larger than ${IMAGE_MAX_BYTES / (1024 * 1024)} MB`);
    return null;
  }
  return { type: "file", role, kind: "image", title: basename(name), path, mime, bytes: size };
}

async function readJsonFile(
  roots: readonly string[],
  base: string,
  name: string,
): Promise<Record<string, unknown> | null> {
  const path = await resolveFile(roots, base, name);
  if (path === null) return null;
  try {
    const value: unknown = JSON.parse(await readFile(path, "utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- facts

function obj(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined;
}

function word(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim().slice(0, max)
    : undefined;
}

function millis(seconds: unknown): number | undefined {
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0
    ? Math.round(seconds * 1000)
    : undefined;
}

function timestamp(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) || time <= 0 ? undefined : new Date(time).toISOString();
}

/** Drops undefined values. */
function compact(record: Record<string, unknown>): JsonObject {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined),
  ) as JsonObject;
}

/** The post's facts from `meta.json`. */
function postFacts(meta: Record<string, unknown> | null): Record<string, unknown> {
  if (meta === null) return {};
  const stats = obj(meta.stats);
  return {
    platform: word(meta.platform, 32),
    handle: word(meta.handle, 100)?.replace(/^@/, ""),
    postId: word(meta.id, 100),
    durationMs: millis(meta.duration_s),
    views: count(stats.views),
    likes: count(stats.likes),
    postedAt: timestamp(meta.posted_at),
  };
}

/**
 * The run's `data`, named like the source facts (`StudioSourceFacts`) so the server can merge
 * them: post facts from `meta.json`, what the tool measured, and `cmItem`, the item's folder on
 * the Mac, where the files that are not uploaded stay.
 */
export function factsFor(
  tool: RunnableTool,
  output: unknown,
  meta: Record<string, unknown> | null,
  itemRel: string,
  outputs: readonly CollectedOutput[],
): JsonObject {
  const base: Record<string, unknown> = { ...postFacts(meta), cmItem: itemRel };
  const uploaded = (role: string) => outputs.filter((o) => o.role === role).length;
  switch (tool) {
    case "cm.download":
      return compact({ ...base, mediaUploaded: uploaded("download.media") });
    case "cm.decode": {
      const manifest = obj(obj(output).manifest);
      const steps = obj(manifest.steps);
      const detail = (step: string) => obj(obj(steps[step]).detail);
      const probe = obj(manifest.probe);
      return compact({
        ...base,
        durationMs: millis(probe.duration_s) ?? base.durationMs,
        width: count(probe.width),
        height: count(probe.height),
        words: count(detail("transcribe").words),
        language: word(detail("transcribe").language, 16),
        scenes: count(detail("scenes").count),
        frames: count(detail("frames").count),
        framesUploaded: uploaded("decode.frames"),
      });
    }
    case "cm.analyze": {
      const result = obj(output);
      const shots = count(result.shots);
      const durationMs = millis(result.duration_s) ?? (base.durationMs as number | undefined);
      const minutes = durationMs === undefined ? 0 : durationMs / 60_000;
      const cutsPerMinute =
        shots === undefined || minutes <= 0
          ? undefined
          : Math.min(Math.round((shots / minutes) * 10) / 10, 600);
      return compact({
        ...base,
        durationMs,
        shots,
        cutsPerMinute,
        reviewed: typeof result.reviewed === "boolean" ? result.reviewed : undefined,
        // Third-party text: stored and shown as data.
        hook: word(obj(obj(result.workflow).story).hook, 500),
        shotsUploaded: uploaded("analysis.shots"),
      });
    }
  }
}

function seconds(durationMs: unknown): string | null {
  return typeof durationMs === "number" ? `${Math.round(durationMs / 1000)} s` : null;
}

/** One line for the run row and the conversation. */
export function summaryFor(
  tool: RunnableTool,
  data: JsonObject,
  outputs: readonly CollectedOutput[],
): string {
  const parts: string[] = [];
  switch (tool) {
    case "cm.download": {
      const by = typeof data.handle === "string" ? ` by @${data.handle}` : "";
      const on = typeof data.platform === "string" ? ` on ${data.platform}` : "";
      const length = seconds(data.durationMs);
      const media = outputs.filter((o) => o.role === "download.media").length;
      return `cm download finished: the post${by}${on}${length === null ? "" : `, ${length}`}; ${media} video${media === 1 ? "" : "s"} uploaded.`;
    }
    case "cm.decode":
      if (typeof data.words === "number") {
        const language = typeof data.language === "string" ? ` (${data.language})` : "";
        parts.push(`${data.words} words${language}`);
      }
      if (typeof data.scenes === "number") parts.push(`${data.scenes} scene cuts`);
      if (typeof data.frames === "number") parts.push(`${data.frames} frames`);
      return `cm decode finished${parts.length === 0 ? "" : `: ${parts.join(", ")}`}.`;
    case "cm.analyze": {
      if (typeof data.shots === "number") parts.push(`${data.shots} shots`);
      const length = seconds(data.durationMs);
      if (length !== null) parts.push(length);
      const unchecked = data.reviewed === false ? " Not checked by eye yet." : "";
      return `cm analyze finished${parts.length === 0 ? "" : `: ${parts.join(", ")}`}.${unchecked}`;
    }
  }
}
