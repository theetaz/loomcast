import { randomBytes } from "node:crypto";
import { readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  CM_ITEM_RE,
  type StudioReviewData,
  type StudioReviewPayload,
  type StudioReviewResult,
} from "@loomcast/contracts";
import { type Handler, type HandlerRegistry, type JobContext, JobFailure } from "../handlers";
import type { Logger } from "../logger";
import {
  REVIEW_BATCH_SHOTS,
  REVIEW_BRIEF,
  REVIEW_BY,
  type ReviewBatchReply,
  ReviewBatchReplySchema,
  type ReviewShot,
  type ReviewStory,
  reviewBatchPrompt,
  reviewRepairPrompt,
  type ShotAnswer,
} from "../producer/prompts/review";
import type { ProducerRunResult, ProducerRuntime } from "../producer/runtime";
import { parsePayload } from "../production/context";
import type { PlatformConnector } from "../production/platform";
import type { FetchLike, Sleep } from "../production/upload";
import { CmError, type CmProgress, cmJobFailure, runCm } from "../tools/cm";
import { CollectError, collectOutputs, reportedItemDir, runWarnings } from "../tools/collect";
import { CM_OUTPUT_FLAGS } from "../tools/registry";
import type { HandlerDeps } from "./index";
import { describeIssues, extractJsonBlock, SessionEvents, truncate } from "./kb-analyze-reference";
import { collectFailure, missingOutputs, uploadRunOutputs } from "./tool-run";

/** How long `cm analyze review` may take. */
const REVIEW_TIMEOUT_MS = 5 * 60_000;
/** How long `cm analyze apply` may take: it rebuilds the reports. */
const APPLY_TIMEOUT_MS = 10 * 60_000;
/** The most shots one review answers; longer videos are cut off with a warning. */
export const REVIEW_MAX_SHOTS = 200;

export interface StudioReviewOptions {
  readonly runtime: ProducerRuntime;
  readonly cmPath: string;
  /** The Content Machine workspace root, resolved. */
  readonly cmRoot: string;
  readonly setCmRoot: boolean;
  readonly cmVersion: string;
  /** Pass `--intel` to `cm analyze apply` (a `cm` that has it), so the intel is reviewed too. */
  readonly intel?: boolean;
  readonly connect: PlatformConnector;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetch?: FetchLike;
  readonly sleep?: Sleep;
}

/**
 * `studio.review`: the eye review of an analysis on the Mac that holds it.
 *
 * 1. `cmItem` is checked against the item pattern again, and
 *    `<cmRoot>/<cmItem>/analysis/breakdown.json` must exist (after `realpath`, inside
 *    `<cmRoot>/library`); otherwise the run fails as `analysis_missing`.
 * 2. `cm analyze review --json --progress ndjson -- <item>` writes `review_tasks.json` and the
 *    answers template `review_answers.json`.
 * 3. A read-only producer session works in the analysis folder (Read and Glob only, no MCP, no
 *    Bash, no web, no Write). It looks at the storyboard and each shot's contact sheet, eight
 *    shots a turn, and answers each batch with one fenced JSON block. The agent validates each
 *    block (every shot of the batch answered once, `madeWith` and `role` from their enums,
 *    bounded strings), allows one repair turn per batch, and writes `review_answers.json` itself.
 * 4. `cm analyze apply --by loomcast-review --json --progress ndjson -- <item>` folds the answers
 *    in and rebuilds the reports.
 * 5. The outputs are collected with the `cm.analyze` rules (without the media) and added to the
 *    review run.
 */
export function studioReviewHandler(options: StudioReviewOptions): Handler<"studio.review"> {
  return async (ctx): Promise<StudioReviewResult> => {
    const payload = parsePayload(ctx);
    ctx.emit("status", { state: "starting" });
    const analysisDir = await findAnalysis(options.cmRoot, payload.cmItem);

    ctx.emit("status", { state: "review", message: "Preparing the review" });
    await cm(ctx, options, ["analyze", "review", ...CM_OUTPUT_FLAGS, "--", payload.cmItem], {
      timeoutMs: REVIEW_TIMEOUT_MS,
    });
    const shots = await readReviewShots(analysisDir);
    if (shots.length === 0) {
      throw new JobFailure("cm_failed", "cm analyze review listed no shots to check");
    }
    const template = await readAnswersTemplate(analysisDir);

    const answers = await reviewByEye(ctx, options.runtime, analysisDir, shots);
    await writeAnswers(analysisDir, fillAnswers(template, shots, answers));

    ctx.emit("status", { state: "apply", message: "Folding the answers into the analysis" });
    const applied = await cm(
      ctx,
      options,
      [
        "analyze",
        "apply",
        "--by",
        REVIEW_BY,
        // Rewrites the research intel from the reviewed breakdown, where `cm` has it.
        ...(options.intel === true ? ["--intel"] : []),
        ...CM_OUTPUT_FLAGS,
        "--",
        payload.cmItem,
      ],
      { timeoutMs: APPLY_TIMEOUT_MS },
    );

    ctx.emit("status", { state: "collecting" });
    let collection: Awaited<ReturnType<typeof collectOutputs>>;
    try {
      if (reportedItemDir("cm.analyze", applied) !== payload.cmItem) {
        throw new JobFailure("cm_failed", "cm analyze apply reported a different item");
      }
      // The media stays with the analysis run; the review uploads the rebuilt reports.
      collection = await collectOutputs({
        tool: "cm.analyze",
        output: applied,
        cmRoot: options.cmRoot,
        target: "asset",
      });
    } catch (error) {
      throw error instanceof CollectError ? collectFailure(error) : error;
    }
    ctx.emit("status", { state: "uploading", progress: 0 });
    const artifactIds = await uploadRunOutputs(ctx, options, payload, collection.outputs);
    if (collection.missing.length > 0) {
      throw missingOutputs(collection.missing, artifactIds.length);
    }

    const data = reviewData(payload, applied, answers.shots);
    const warnings = runWarnings(applied, collection.skipped);
    if (shots.length < answers.totalShots) {
      warnings.push({
        code: "shots_capped",
        message: `Only the first ${shots.length} of ${answers.totalShots} shots were checked by eye.`,
      });
    }
    return {
      summary: `Checked by eye: ${data.changedShots} of ${data.shots} shot${data.shots === 1 ? "" : "s"} changed.`,
      // Small by construction: counts, labels and at most `STUDIO_LIMITS.warnings` warnings.
      data: warnings.length === 0 ? data : { ...data, warnings },
      artifactIds,
      cmVersion: options.cmVersion.slice(0, 64),
    };
  };
}

// ---------------------------------------------------------------- the analysis on this Mac

/**
 * The analysis folder of `cmItem`, resolved, when its `breakdown.json` is there. The item must
 * match the pattern and resolve inside `<cmRoot>/library`.
 */
export async function findAnalysis(cmRoot: string, cmItem: string): Promise<string> {
  if (!CM_ITEM_RE.test(cmItem) || cmItem.split("/").some((segment) => /^\.+$/.test(segment))) {
    throw new JobFailure("invalid_payload", "The analysis item is not a library item");
  }
  const missing = new JobFailure(
    "analysis_missing",
    "This Mac no longer has this analysis. Analyse again.",
  );
  let library: string;
  let dir: string;
  try {
    library = await realpath(join(cmRoot, "library"));
    dir = await realpath(join(cmRoot, cmItem, "analysis"));
  } catch {
    throw missing;
  }
  if (!isInside(library, dir)) {
    throw new JobFailure(
      "invalid_payload",
      "The analysis lies outside the Content Machine library",
    );
  }
  try {
    if (!(await stat(join(dir, "breakdown.json"))).isFile()) throw missing;
  } catch {
    throw missing;
  }
  return dir;
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** Runs one `cm` step and returns its JSON; a failure is the job's error by `cm`'s kind. */
async function cm(
  ctx: JobContext<"studio.review">,
  options: StudioReviewOptions,
  argv: readonly string[],
  limits: { readonly timeoutMs: number },
): Promise<unknown> {
  try {
    const result = await runCm({
      cmPath: options.cmPath,
      argv,
      ...(options.setCmRoot ? { cmRoot: options.cmRoot } : {}),
      ...(options.env === undefined ? {} : { env: options.env }),
      signal: ctx.signal,
      timeoutMs: limits.timeoutMs,
      onProgress: (progress: CmProgress) =>
        ctx.emit("status", {
          state: progress.phase,
          ...(progress.message.length > 0 ? { message: progress.message } : {}),
        }),
      onLog: (line) => ctx.log.debug("cm", { line: line.slice(0, 500) }),
    });
    return result.output;
  } catch (error) {
    throw error instanceof CmError ? cmJobFailure(error) : error;
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function readJson(path: string, what: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    throw new JobFailure("cm_failed", `cm analyze review did not write a readable ${what}`);
  }
}

/** A contact sheet path relative to the analysis folder, or null when it is not a plain one. */
function sheetPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 200) return null;
  if (isAbsolute(value) || value.split(/[\\/]/).some((part) => part === ".." || part === "")) {
    return null;
  }
  return value.replaceAll("\\", "/");
}

/**
 * The shots of `review_tasks.json`, in index order, at most `REVIEW_MAX_SHOTS`. Only the id,
 * index, times, priority and contact sheet are read; the rest (the tools' evidence and the words
 * said) stays in the file for the session to read as data.
 */
export async function readReviewShots(analysisDir: string): Promise<ReviewShot[]> {
  const tasks = record(await readJson(join(analysisDir, "review_tasks.json"), "review_tasks.json"));
  const list = Array.isArray(tasks.shots) ? tasks.shots : [];
  const shots: ReviewShot[] = [];
  const seen = new Set<number>();
  for (const entry of list) {
    const shot = record(entry);
    const { index, id, start, end } = shot;
    if (
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      seen.has(index) ||
      typeof id !== "string" ||
      id.length === 0 ||
      id.length > 64
    ) {
      continue;
    }
    seen.add(index);
    shots.push({
      index,
      id,
      start: typeof start === "number" && Number.isFinite(start) ? start : 0,
      end: typeof end === "number" && Number.isFinite(end) ? end : 0,
      priority: shot.priority === "high" ? "high" : "normal",
      sheet: sheetPath(record(shot.images).sheet),
    });
  }
  return shots.sort((a, b) => a.index - b.index);
}

/** The answers template `cm analyze review` wrote. */
async function readAnswersTemplate(analysisDir: string): Promise<Record<string, unknown>> {
  const template = await readJson(join(analysisDir, "review_answers.json"), "review_answers.json");
  if (typeof template !== "object" || template === null || Array.isArray(template)) {
    throw new JobFailure("cm_failed", "cm analyze review wrote an unusable review_answers.json");
  }
  return template as Record<string, unknown>;
}

// ---------------------------------------------------------------- the session

export interface ReviewAnswers {
  readonly shots: ReadonlyMap<number, ShotAnswer>;
  readonly story: ReviewStory | undefined;
  /** Shots `review_tasks.json` listed, before the cap. */
  readonly totalShots: number;
}

export type BatchCheck =
  | { readonly ok: true; readonly reply: ReviewBatchReply }
  | { readonly ok: false; readonly problems: string[] };

/**
 * Checks one batch's reply: one fenced JSON block, valid against the schema, answering every shot
 * of the batch exactly once and no other, with the story when it is the last batch.
 */
export function checkBatchReply(
  text: string,
  batch: readonly ReviewShot[],
  last: boolean,
): BatchCheck {
  const block = extractJsonBlock(text);
  if (block === null) {
    return { ok: false, problems: ["The reply has no fenced ```json code block."] };
  }
  let value: unknown;
  try {
    value = JSON.parse(block.json);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, problems: [`The JSON block is not valid JSON: ${truncate(reason, 300)}`] };
  }
  const parsed = ReviewBatchReplySchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, problems: describeIssues(parsed.error.issues) };
  }
  const problems: string[] = [];
  const wanted = new Set(batch.map((shot) => shot.index));
  const answered = new Set<number>();
  for (const answer of parsed.data.shots) {
    if (!wanted.has(answer.index)) {
      problems.push(`Shot ${answer.index} is not in this batch.`);
    } else if (answered.has(answer.index)) {
      problems.push(`Shot ${answer.index} is answered twice.`);
    }
    answered.add(answer.index);
  }
  for (const index of wanted) {
    if (!answered.has(index)) problems.push(`Shot ${index} has no answer.`);
  }
  if (last && parsed.data.story === undefined) {
    problems.push("The last batch must include the story.");
  }
  return problems.length === 0 ? { ok: true, reply: parsed.data } : { ok: false, problems };
}

/** Runs the session over every batch, one repair turn per batch, and returns the answers. */
async function reviewByEye(
  ctx: JobContext<"studio.review">,
  runtime: ProducerRuntime,
  analysisDir: string,
  listed: readonly ReviewShot[],
): Promise<ReviewAnswers> {
  const shots = listed.slice(0, REVIEW_MAX_SHOTS);
  const batches: ReviewShot[][] = [];
  for (let start = 0; start < shots.length; start += REVIEW_BATCH_SHOTS) {
    batches.push(shots.slice(start, start + REVIEW_BATCH_SHOTS));
  }
  const events = new SessionEvents(ctx);
  let sessionId: string | undefined;
  const turn = async (prompt: string): Promise<ProducerRunResult> => {
    const result = await runtime.run({
      prompt,
      ...(sessionId === undefined ? {} : { resumeId: sessionId }),
      cwd: analysisDir,
      signal: ctx.signal,
      jobType: "studio.review",
      // No MCP server: the session only looks at files.
      brief: REVIEW_BRIEF,
      onEvent: (event) => events.emit(event),
      onDelta: () => {},
    });
    sessionId = result.sessionId;
    return result;
  };

  const answers = new Map<number, ShotAnswer>();
  let story: ReviewStory | undefined;
  let done = 0;
  for (const [position, batch] of batches.entries()) {
    const number = position + 1;
    const last = number === batches.length;
    const first = batch[0]?.index ?? 0;
    ctx.emit("status", {
      state: "review",
      progress: Math.round((done / shots.length) * 1000) / 1000,
      message: `shot ${done + 1} of ${shots.length}`,
    });
    const reply = await turn(
      reviewBatchPrompt({ batch, number, batches: batches.length, totalShots: shots.length }),
    );
    let checked = checkBatchReply(reply.finalText, batch, last);
    if (!checked.ok) {
      ctx.log.warn("review batch did not validate; asking for a repair", {
        batch: number,
        firstShot: first,
        problems: checked.problems.length,
      });
      ctx.emit("status", {
        state: "repairing",
        message: truncate(
          `Batch ${number} did not validate: ${checked.problems.join("; ")}`,
          1_000,
        ),
      });
      const repaired = await turn(reviewRepairPrompt(checked.problems, batch, last));
      checked = checkBatchReply(repaired.finalText, batch, last);
      if (!checked.ok) {
        throw new JobFailure(
          "review_invalid",
          truncate(
            `The review session did not answer batch ${number} validly: ${checked.problems.join("; ")}`,
            2_000,
          ),
        );
      }
    }
    for (const answer of checked.reply.shots) answers.set(answer.index, answer);
    story = checked.reply.story ?? story;
    done += batch.length;
  }
  return { shots: answers, story, totalShots: listed.length };
}

// ---------------------------------------------------------------- the answers file

/** The probabilities, normalised to add up to 1 and rounded to three places. */
function normalised(probs: ShotAnswer["madeWith"]): Record<string, number> {
  const entries = Object.entries(probs).filter(([, p]) => p > 0);
  const total = entries.reduce((sum, [, p]) => sum + p, 0);
  return Object.fromEntries(
    entries.map(([label, p]) => [label, Math.round((p / total) * 1000) / 1000]),
  );
}

/**
 * The answers file: the template `cm` wrote, with each answered shot (matched by id) filled in,
 * the story set and `by` naming the review. Fields the review does not answer are kept.
 */
export function fillAnswers(
  template: Record<string, unknown>,
  shots: readonly ReviewShot[],
  answers: ReviewAnswers,
): Record<string, unknown> {
  const byId = new Map<string, ShotAnswer>();
  for (const shot of shots) {
    const answer = answers.shots.get(shot.index);
    if (answer !== undefined) byId.set(shot.id, answer);
  }
  const listed = Array.isArray(template.shots) ? template.shots : [];
  const filled = listed.map((entry) => {
    const shot = record(entry);
    const answer = typeof shot.id === "string" ? byId.get(shot.id) : undefined;
    if (answer === undefined) return entry;
    byId.delete(shot.id as string);
    return {
      ...shot,
      label_probs: normalised(answer.madeWith),
      evidence: answer.evidence,
      description: answer.description,
      narrative: { ...record(shot.narrative), role: answer.role, point: answer.point },
      ...(answer.overlayText === undefined || answer.overlayText.length === 0
        ? {}
        : { overlay_text: answer.overlayText }),
    };
  });
  // Shots the template left out are added in the same shape.
  for (const [id, answer] of byId) {
    filled.push({
      id,
      label_probs: normalised(answer.madeWith),
      evidence: answer.evidence,
      description: answer.description,
      narrative: { role: answer.role, point: answer.point },
      ...(answer.overlayText === undefined || answer.overlayText.length === 0
        ? {}
        : { overlay_text: answer.overlayText }),
    });
  }
  const story = answers.story;
  return {
    ...template,
    by: REVIEW_BY,
    shots: filled,
    ...(story === undefined
      ? {}
      : {
          story: {
            ...record(template.story),
            summary: story.summary,
            hook: story.hook,
            highlights: story.highlights,
          },
        }),
  };
}

/** Writes `review_answers.json` atomically. */
async function writeAnswers(analysisDir: string, answers: Record<string, unknown>): Promise<void> {
  const path = join(analysisDir, "review_answers.json");
  const temporary = join(analysisDir, `.review_answers.${randomBytes(4).toString("hex")}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(answers, null, 2)}\n`, "utf8");
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

// ---------------------------------------------------------------- the result

/**
 * The review run's `data`: the shot count, how many changed and the shots per way of making
 * after the review (from the rebuilt workflow's shot list, else from the answers).
 */
export function reviewData(
  payload: StudioReviewPayload,
  applied: unknown,
  answers: ReadonlyMap<number, ShotAnswer>,
): StudioReviewData & { cmItem: string } {
  const output = record(applied);
  const shotList = Array.isArray(record(output.workflow).shot_list)
    ? (record(output.workflow).shot_list as unknown[])
    : [];
  const madeWith: Record<string, number> = {};
  const count = (label: unknown) => {
    if (typeof label !== "string" || !/^[a-z0-9_]{1,64}$/.test(label)) return;
    madeWith[label] = (madeWith[label] ?? 0) + 1;
  };
  if (shotList.length > 0) {
    for (const shot of shotList) count(record(shot).made_with);
  } else {
    for (const answer of answers.values()) {
      const top = Object.entries(answer.madeWith).sort((a, b) => b[1] - a[1])[0];
      count(top?.[0]);
    }
  }
  const listed = output.shots;
  const shots =
    typeof listed === "number" && Number.isInteger(listed) && listed >= 0
      ? listed
      : shotList.length > 0
        ? shotList.length
        : answers.size;
  const changed = Array.isArray(output.changed_shots)
    ? output.changed_shots.filter((index) => typeof index === "number").length
    : 0;
  return {
    reviewed: true,
    shots,
    changedShots: Math.min(changed, shots),
    madeWith,
    reviewOf: payload.analysisRunId,
    cmItem: payload.cmItem,
  };
}

// ---------------------------------------------------------------- start-up

/**
 * Registers `studio.review` when `tool.run` found a working `cm` with its breakdown engine: the
 * review runs `cm analyze review` and `apply` with the same `cm`. Throws otherwise, and
 * `createHandlers` leaves the job type unadvertised.
 */
export async function installStudioReview(
  registry: HandlerRegistry,
  deps: HandlerDeps,
  extra: {
    runtime?: ProducerRuntime;
    connect?: PlatformConnector;
    env?: NodeJS.ProcessEnv;
    fetch?: FetchLike;
    sleep?: Sleep;
    log?: Logger;
  } = {},
): Promise<void> {
  const probe = registry.cm.probe();
  if (probe === null) {
    throw new Error("cm is not usable on this Mac, so analyses cannot be reviewed here");
  }
  if (!registry.cm.has("cm.analyze")) {
    throw new Error("cm has no breakdown engine on this Mac, so analyses cannot be reviewed here");
  }
  const runtime =
    extra.runtime ??
    new (await import("../producer/sdk-runtime")).SdkProducerRuntime({
      protectedDirs: [deps.paths.home],
      log: deps.log,
    });
  const connect = extra.connect ?? (await import("../production/platform")).mcpPlatformConnector();
  registry.register(
    "studio.review",
    studioReviewHandler({
      runtime,
      cmPath: probe.cmPath,
      cmRoot: probe.cmRoot,
      setCmRoot: probe.setCmRoot,
      cmVersion: probe.cmVersion,
      intel: registry.cm.supports("cm.signature"),
      connect,
      ...(extra.env === undefined ? {} : { env: extra.env }),
      ...(extra.fetch === undefined ? {} : { fetch: extra.fetch }),
      ...(extra.sleep === undefined ? {} : { sleep: extra.sleep }),
    }),
  );
  (extra.log ?? deps.log).info("eye reviews available", { cmVersion: probe.cmVersion });
}
