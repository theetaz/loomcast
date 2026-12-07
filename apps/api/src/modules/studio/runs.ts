import {
  ACTIVE_STUDIO_RUN_STATUSES,
  type ChatModelId,
  CmItemSchema,
  DEFAULT_SKILL_RUN_CONTEXT_ROLES,
  IdSchema,
  isStudioSourceUrl,
  JOB_PRIORITIES,
  type JobError,
  type JobType,
  type JsonObject,
  type ProgressStepKey,
  parseToolArgs,
  type RunnableTool,
  type RunnableToolDefinition,
  SkillMetaSchema,
  type SkillRefInput,
  STUDIO_LIMITS,
  STUDIO_REVIEW_TOOL,
  STUDIO_SKILL_TOOL,
  type StudioRequestedVia,
  type StudioRun,
  type StudioRunDetail,
  type StudioRunFollowUp,
  type StudioRunProgress,
  type StudioRunStatus,
  StudioRunWarningSchema,
  type StudioSkillRunPurpose,
  TERMINAL_STUDIO_RUN_STATUSES,
  TEXT_SKILL_OUTPUT_TYPES,
  TEXT_STAGES,
  type ToolRunTarget,
  toolRegistry,
} from "@loomcast/contracts";
import {
  assets,
  jobEvents,
  jobs,
  type StudioProjectRow,
  type StudioRunRow,
  skills,
  skillVersions,
  studioArtifacts,
  studioRuns,
  studioSources,
} from "@loomcast/db";
import { and, asc, count, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { conflict, forbidden, HttpError, notFound, validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";
import { actorColumns, type StudioActor } from "./actor";
import type { StudioContext } from "./context";
import { runJobKey } from "./executor";
import { loadArtifacts, toStudioRuns } from "./mappers";
import { findProjectRow, projectNotFound, writableProject } from "./projects";
import { mergeSourceFactsTx } from "./sources";

/**
 * Executes the runs Loomcast starts. `enqueue` runs inside the transaction that inserts the run
 * and answers the job it queued (null leaves the run `queued` with no job); `cancel` asks the
 * executor to stop a run. Workstream B's `tool.run` executor implements it.
 */
export interface RunExecutor {
  enqueue(
    tx: Transaction,
    run: StudioRunRow,
    target: ToolRunTarget,
  ): Promise<{ jobId: string | null }>;
  cancel(run: StudioRunRow): Promise<void>;
}

export interface CreateRunInput {
  studioProjectId: string;
  tool: RunnableTool;
  args?: JsonObject;
  /** The source to run on; required for a tool that runs on a source. */
  sourceId?: string;
  /** Default: the tool's own stage. */
  stage?: ProgressStepKey;
  /** Default `ui`. */
  requestedVia?: StudioRequestedVia;
  /** The Chat conversation the run was asked for in. */
  conversationId?: string;
}

/** A run a person or an agent asked for: `create` plus the request's own rules. */
export interface StartRunInput extends CreateRunInput {
  /** The request's id: a repeat answers the run the first one made. Unique per project. */
  clientRequestId?: string;
  /** Runs to queue when this one succeeds; kept in the run's `data.followUps`. */
  followUps?: StudioRunFollowUp[];
  /** The run this one runs again; it must be a run of the same project. */
  retryOf?: string;
}

export interface StartedRun {
  run: StudioRun;
  /** True when the answer is an earlier run: the same request, or the same tool already active. */
  reused: boolean;
}

/**
 * A skill run on a project's artifacts (spec 3d, 3g). `stage` runs a text stage's skill and needs
 * `stage`; `skill_draft` runs the skill author for `draftId` (the skill drafts service starts it).
 */
export interface SkillRunInput {
  studioProjectId: string;
  /** Default `stage`. */
  purpose?: StudioSkillRunPurpose;
  stage?: ProgressStepKey;
  /** A published skill; a null or missing version means its current one. */
  skill: SkillRefInput;
  draftId?: string;
  instruction?: string;
  /** The project's artifacts to read; default the pinned ones and the newest analysis. */
  contextArtifactIds?: string[];
  requestedVia?: StudioRequestedVia;
  conversationId?: string | null;
}

export interface ReviewOptions {
  /** Queued by the server after the analysis succeeded (priority 5; once per analysis). */
  followUp?: boolean;
  requestedVia?: StudioRequestedVia;
  conversationId?: string | null;
}

export interface RecordRunInput {
  studioProjectId: string;
  /** Updates this external run instead of creating one. */
  runId?: string;
  /** Any catalogue tool id. */
  tool: string;
  args?: JsonObject;
  sourceId?: string;
  stage?: ProgressStepKey;
  status: StudioRunStatus;
  summary?: string;
  data?: JsonObject;
  error?: { code: string; message: string };
  startedAt?: string;
  finishedAt?: string;
  /** Default `mcp`. */
  requestedVia?: StudioRequestedVia;
  /** The chat model that did the work, for a delegated step. */
  model?: ChatModelId;
}

/**
 * A change of a run's state, as an executor reports it. Fields left out stay. `startedAt` defaults
 * to now when the run starts and `finishedAt` when it ends. A run that succeeds merges the facts of
 * `data` into its source.
 */
export interface RunStatePatch {
  status?: StudioRunStatus;
  progress?: StudioRunProgress | null;
  summary?: string | null;
  data?: JsonObject;
  error?: JobError | null;
  deviceId?: string | null;
  jobId?: string | null;
  /** The attempt it is on: up by one with each automatic retry or lost lease. */
  attempt?: number;
  startedAt?: Date | null;
  finishedAt?: Date | null;
}

export interface RunsService {
  /**
   * Starts a runnable tool on a project (or one of its sources): checks the arguments against the
   * tool's schema, resolves the target from the source, inserts the run as `queued` and hands it
   * to the executor. 400 for bad arguments or a missing source, 422 `unsupported_source` for a
   * source the tool cannot run on yet. Runs in `tx` when given.
   */
  create(input: CreateRunInput, actor: StudioActor, tx?: Transaction): Promise<StudioRun>;
  /**
   * What the REST route and `studio.run_tool` call (spec 4b). A `clientRequestId` the project has
   * seen answers that run; the same tool and args on the same source while such a run is queued or
   * running answer that run; both with `reused: true` and no new job. Otherwise `create`, after
   * the project's cap of `STUDIO_LIMITS.activeRunsPerProject` active runs (409 conflict).
   */
  start(input: StartRunInput, actor: StudioActor): Promise<StartedRun>;
  /**
   * Creates or updates (by `runId`) an `external` run: a tool an agent ran itself. Job tokens may
   * not record runs (403).
   */
  record(input: RecordRunInput, actor: StudioActor): Promise<{ run: StudioRun; created: boolean }>;
  /** Applies an executor's report to a run; see `RunStatePatch`. Null for an unknown run. */
  update(runId: string, patch: RunStatePatch, tx?: Transaction): Promise<StudioRun | null>;
  /**
   * Cancels a queued or running run: asks the executor to stop it, and marks it cancelled at once
   * when it has no job. A finished run is returned as it is.
   */
  cancel(runId: string, actor: StudioActor): Promise<StudioRun>;
  /**
   * Queues the eye review of a succeeded `cm.analyze` run (spec 3c): a `review` run on the same
   * source whose `studio.review` job is tied to the Mac that ran the analysis. An active review of
   * the same analysis is answered with `reused: true`; a follow-up is queued once per analysis.
   * 422 for any other run, or an analysis without its `data.cmItem` or its device.
   */
  review(
    analysisRunId: string,
    actor: StudioActor,
    options?: ReviewOptions,
    tx?: Transaction,
  ): Promise<StartedRun>;
  /**
   * Queues a skill run (`studio.run_skill`) on a project's artifacts. A `stage` run needs a text
   * stage (idea, research, script) and a skill that produces text (script, ideas, analysis,
   * research): 422 `unsupported_skill` otherwise or for an unknown skill. Context artifacts must be
   * the project's (400). At most `STUDIO_LIMITS.activeSkillRunsPerWorkspace` skill runs are active
   * per workspace and five runs per project (409 conflict).
   */
  runSkill(input: SkillRunInput, actor: StudioActor, tx?: Transaction): Promise<StudioRun>;
  /**
   * "Try now" on a run that waits for an automatic retry: its job may start at once. 409 conflict
   * for a run that does not wait for a retry.
   */
  retryNow(runId: string, actor: StudioActor): Promise<StudioRun>;
  /** The run, its artifacts and the last lines of its job's log; or null. */
  get(runId: string): Promise<StudioRunDetail | null>;
  /** The run row, or null. */
  getRow(runId: string, executor?: Executor): Promise<StudioRunRow | null>;
  /** The run of a `tool.run` job, or null. */
  findByJob(jobId: string, executor?: Executor): Promise<StudioRunRow | null>;
}

const runNotFound = () => notFound("No studio run has that id.");

const unsupportedSource = (message: string) => new HttpError(422, "unsupported_source", message);

const unsupportedSkill = (message: string) => new HttpError(422, "unsupported_skill", message);

const isTerminal = (status: StudioRunStatus) =>
  (TERMINAL_STUDIO_RUN_STATUSES as readonly string[]).includes(status);

/** Keys of a run's `data` the server writes, which a tool's result never replaces. */
const SERVER_DATA_KEYS = ["followUps"] as const;

/**
 * A finished run's `data`: the tool's result, with the server's own keys kept and `warnings`
 * checked (at most `STUDIO_LIMITS.warnings` of `{code, message}`; anything else is dropped), so a
 * run that succeeded with warnings lists them (spec 4d).
 */
export function runResultData(previous: JsonObject, result: JsonObject): JsonObject {
  const merged: JsonObject = { ...result };
  for (const key of SERVER_DATA_KEYS) {
    if (previous[key] !== undefined) merged[key] = previous[key];
  }
  if (merged.warnings !== undefined) {
    const warnings = z.array(z.unknown()).safeParse(merged.warnings);
    const kept = warnings.success
      ? warnings.data.flatMap((warning) => {
          const parsed = StudioRunWarningSchema.safeParse(warning);
          return parsed.success ? [parsed.data] : [];
        })
      : [];
    if (kept.length === 0) delete merged.warnings;
    else merged.warnings = kept.slice(0, STUDIO_LIMITS.warnings);
  }
  return merged;
}

/** JSON with sorted keys, to compare two runs' args. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** What a tool runs on, from its source. */
async function resolveTarget(
  tx: Transaction,
  project: StudioProjectRow,
  tool: RunnableTool,
  sourceId: string | undefined,
): Promise<ToolRunTarget> {
  const definition: RunnableToolDefinition = toolRegistry[tool];
  if (definition.target === "none") return { kind: "none" };
  if (sourceId === undefined) {
    throw validationFailed([{ path: "sourceId", message: `${tool} runs on a source` }]);
  }
  const [source] = await tx
    .select()
    .from(studioSources)
    .where(and(eq(studioSources.id, sourceId), eq(studioSources.studioProjectId, project.id)))
    .limit(1);
  if (source === undefined) {
    throw validationFailed([
      { path: "sourceId", message: "No source with that id in this project" },
    ]);
  }
  if (source.kind === "link" && source.url !== null) {
    if (!isStudioSourceUrl(source.url)) {
      throw unsupportedSource("The link is not a public post link a tool can fetch.");
    }
    return { kind: "url", url: source.url };
  }
  if (source.kind === "upload" && source.assetId !== null) {
    const [asset] = await tx
      .select({ id: assets.id, filename: assets.filename, status: assets.status })
      .from(assets)
      .where(eq(assets.id, source.assetId));
    if (asset === undefined || asset.status !== "ready") {
      throw unsupportedSource("The uploaded file is not ready.");
    }
    return { kind: "asset", assetId: asset.id, filename: asset.filename.slice(0, 200) };
  }
  throw unsupportedSource("Tools cannot run on Library items or Knowledge references yet.");
}

/** The run's state after `patch`, with its times filled in. */
function patchValues(row: StudioRunRow, patch: RunStatePatch, now: Date) {
  const values: Partial<typeof studioRuns.$inferInsert> = {};
  if (patch.progress !== undefined) values.progress = patch.progress;
  if (patch.summary !== undefined) values.summary = patch.summary;
  if (patch.data !== undefined) values.data = patch.data;
  if (patch.error !== undefined) values.error = patch.error;
  if (patch.deviceId !== undefined) values.deviceId = patch.deviceId;
  if (patch.jobId !== undefined) values.jobId = patch.jobId;
  if (patch.attempt !== undefined) values.attempt = patch.attempt;
  if (patch.startedAt !== undefined) values.startedAt = patch.startedAt;
  if (patch.finishedAt !== undefined) values.finishedAt = patch.finishedAt;
  if (patch.status !== undefined && patch.status !== row.status) {
    values.status = patch.status;
    if (patch.status === "queued") {
      values.startedAt ??= null;
      values.finishedAt ??= null;
    } else if (patch.status === "running") {
      if (patch.startedAt === undefined) values.startedAt = row.startedAt ?? now;
      values.finishedAt ??= null;
    } else {
      if (patch.startedAt === undefined && row.startedAt === null) values.startedAt = now;
      if (patch.finishedAt === undefined) values.finishedAt = now;
      values.progress ??= null;
    }
  }
  return values;
}

export function createRunsService(ctx: StudioContext, executor: RunExecutor): RunsService {
  const { db, changes } = ctx;

  async function getRow(runId: string, from: Executor = db): Promise<StudioRunRow | null> {
    if (!IdSchema.safeParse(runId).success) return null;
    const [row] = await from.select().from(studioRuns).where(eq(studioRuns.id, runId));
    return row ?? null;
  }

  async function mapped(tx: Executor, row: StudioRunRow): Promise<StudioRun> {
    const [run] = await toStudioRuns(tx, [row], ctx.live);
    if (run === undefined) throw new Error("the run could not be mapped");
    return run;
  }

  async function applyPatch(tx: Transaction, row: StudioRunRow, patch: RunStatePatch) {
    const values = patchValues(row, patch, ctx.clock.now());
    const [updated] =
      Object.keys(values).length === 0
        ? [row]
        : await tx.update(studioRuns).set(values).where(eq(studioRuns.id, row.id)).returning();
    if (updated === undefined) throw runNotFound();
    if (updated.status === "succeeded" && row.status !== "succeeded" && updated.sourceId !== null) {
      if (await mergeSourceFactsTx(tx, updated.sourceId, updated.data)) {
        await changes.source(tx, updated.workspaceId, updated.studioProjectId);
      }
    }
    await changes.run(tx, updated);
    return updated;
  }

  /**
   * Queues `type` for a review or skill run, tied to the run by its id, and stores the job on the
   * run. Without a jobs service the run stays `queued` with no job.
   */
  async function enqueueStudioJob(
    tx: Transaction,
    row: StudioRunRow,
    job: { type: JobType; payload: unknown; deviceAffinity?: string | null; priority?: number },
  ): Promise<StudioRunRow> {
    if (ctx.jobs === null) return row;
    if (row.requestedByUser === null) throw new Error("a studio job needs the user it runs for");
    const { job: queued } = await ctx.jobs.enqueue(tx, {
      type: job.type,
      payload: job.payload,
      workspaceId: row.workspaceId,
      deviceAffinity: job.deviceAffinity ?? null,
      idempotencyKey: runJobKey(row.id),
      createdBy: row.requestedByUser,
      ...(job.priority === undefined ? {} : { priority: job.priority }),
    });
    const [updated] = await tx
      .update(studioRuns)
      .set({ jobId: queued.id })
      .where(eq(studioRuns.id, row.id))
      .returning();
    return updated ?? row;
  }

  async function review(
    analysisRunId: string,
    actor: StudioActor,
    options: ReviewOptions,
    tx: Transaction,
  ): Promise<StartedRun> {
    const analysis = await getRow(analysisRunId, tx);
    if (analysis === null) throw runNotFound();
    const project = await writableProject(tx, analysis.studioProjectId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`studio.runs:${project.id}`}))`);
    if (
      analysis.kind !== "tool" ||
      analysis.tool !== "cm.analyze" ||
      analysis.status !== "succeeded"
    ) {
      throw validationFailed([
        { path: "runId", message: "Only a succeeded cm.analyze run can be checked by eye" },
      ]);
    }
    const cmItem = CmItemSchema.safeParse(analysis.data.cmItem);
    if (!cmItem.success) {
      throw validationFailed([
        { path: "runId", message: "The analysis did not say where cm keeps the post" },
      ]);
    }
    if (analysis.deviceId === null) {
      throw validationFailed([{ path: "runId", message: "No studio Mac holds this analysis" }]);
    }
    const reviews = await tx
      .select()
      .from(studioRuns)
      .where(and(eq(studioRuns.parentRunId, analysis.id), eq(studioRuns.kind, "review")))
      .orderBy(desc(studioRuns.createdAt));
    const active = reviews.find((row) => !isTerminal(row.status));
    const earlier = options.followUp === true ? reviews[0] : active;
    if (earlier !== undefined) return { run: await mapped(tx, earlier), reused: true };

    const author = actorColumns(actor);
    const [row] = await tx
      .insert(studioRuns)
      .values({
        studioProjectId: project.id,
        workspaceId: project.workspaceId,
        kind: "review",
        sourceId: analysis.sourceId,
        stage: analysis.stage,
        tool: STUDIO_REVIEW_TOOL,
        args: {},
        executor: "agent",
        parentRunId: analysis.id,
        requestedVia: options.requestedVia ?? "ui",
        conversationId: options.conversationId ?? null,
        // The server queues follow-ups for the person who asked for the analysis.
        requestedByUser: author.userId ?? analysis.requestedByUser,
        requestedByToken: actor.kind === "system" ? null : author.tokenId,
      })
      .returning();
    if (row === undefined) throw new Error("the review was not inserted");
    const queued = await enqueueStudioJob(tx, row, {
      type: "studio.review",
      payload: {
        workspaceId: row.workspaceId,
        studioProjectId: row.studioProjectId,
        runId: row.id,
        analysisRunId: analysis.id,
        cmItem: cmItem.data,
      },
      deviceAffinity: analysis.deviceId,
      priority: options.followUp === true ? JOB_PRIORITIES.followUp : JOB_PRIORITIES.interactive,
    });
    await changes.run(tx, queued);
    return { run: await mapped(tx, queued), reused: false };
  }

  async function cancelOne(runId: string): Promise<StudioRun> {
    const row = await transaction(db, async (tx) => {
      const found = await getRow(runId, tx);
      if (found === null) throw runNotFound();
      await writableProject(tx, found.studioProjectId);
      return found;
    });
    if (isTerminal(row.status)) {
      return mapped(db, row);
    }
    await executor.cancel(row);
    if (row.jobId === null) {
      return transaction(db, async (tx) =>
        mapped(
          tx,
          await applyPatch(tx, row, {
            status: "cancelled",
            error: { code: "cancelled", message: "The run was cancelled.", retryable: true },
          }),
        ),
      );
    }
    const fresh = await getRow(runId);
    return mapped(db, fresh ?? row);
  }

  /** 409 when the project already runs `STUDIO_LIMITS.activeRunsPerProject` runs. */
  async function checkProjectCap(tx: Executor, studioProjectId: string) {
    const [active] = await tx
      .select({ total: count() })
      .from(studioRuns)
      .where(
        and(
          eq(studioRuns.studioProjectId, studioProjectId),
          inArray(studioRuns.status, [...ACTIVE_STUDIO_RUN_STATUSES]),
        ),
      );
    if ((active?.total ?? 0) >= STUDIO_LIMITS.activeRunsPerProject) {
      throw conflict(
        `A project runs at most ${STUDIO_LIMITS.activeRunsPerProject} runs at a time. Wait for one to finish.`,
      );
    }
  }

  /** The published skill and version a run loads, with what its current version declares. */
  async function resolveSkill(tx: Executor, ref: SkillRefInput) {
    const [skill] = await tx.select().from(skills).where(eq(skills.name, ref.name));
    if (skill === undefined) throw unsupportedSkill(`No published skill is called ${ref.name}.`);
    const [version] = await tx
      .select({ version: skillVersions.version })
      .from(skillVersions)
      .where(
        and(
          eq(skillVersions.skillId, skill.id),
          ref.version == null
            ? eq(skillVersions.id, skill.currentVersionId)
            : eq(skillVersions.version, ref.version),
        ),
      );
    if (version === undefined) {
      throw unsupportedSkill(`${ref.name} has no version ${ref.version}.`);
    }
    return {
      name: skill.name,
      version: version.version,
      meta: SkillMetaSchema.parse(skill.meta),
    };
  }

  /**
   * The artifacts a skill run reads: the named ones, which must be the project's, or by default
   * the pinned ones and the newest of each default role.
   */
  async function contextArtifacts(
    tx: Executor,
    studioProjectId: string,
    ids: readonly string[] | undefined,
  ): Promise<string[]> {
    if (ids !== undefined) {
      if (ids.length === 0) return [];
      const found = await tx
        .select({ id: studioArtifacts.id })
        .from(studioArtifacts)
        .where(
          and(
            eq(studioArtifacts.studioProjectId, studioProjectId),
            inArray(studioArtifacts.id, [...ids]),
          ),
        );
      const known = new Set(found.map((row) => row.id));
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length > 0) {
        throw validationFailed([
          { path: "contextArtifactIds", message: "Name artifacts of this project only" },
        ]);
      }
      return [...ids];
    }
    const rows = await tx
      .select({
        id: studioArtifacts.id,
        role: studioArtifacts.role,
        pinned: studioArtifacts.pinned,
      })
      .from(studioArtifacts)
      .where(
        and(
          eq(studioArtifacts.studioProjectId, studioProjectId),
          isNotNull(studioArtifacts.text),
          or(
            eq(studioArtifacts.pinned, true),
            inArray(studioArtifacts.role, [...DEFAULT_SKILL_RUN_CONTEXT_ROLES]),
          ),
        ),
      )
      .orderBy(
        desc(studioArtifacts.createdAt),
        desc(studioArtifacts.position),
        asc(studioArtifacts.id),
      );
    const picked: string[] = [];
    const roles = new Set<string>();
    for (const row of rows) {
      if (row.pinned) picked.push(row.id);
    }
    for (const row of rows) {
      if (row.pinned || roles.has(row.role)) continue;
      roles.add(row.role);
      picked.push(row.id);
    }
    return picked.slice(0, STUDIO_LIMITS.contextArtifacts);
  }

  async function runSkill(input: SkillRunInput, actor: StudioActor, tx: Transaction) {
    const project = await writableProject(tx, input.studioProjectId);
    // Skill runs of one workspace are counted under one lock, so the cap holds.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`studio.skill-runs:${project.workspaceId}`}))`,
    );
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`studio.runs:${project.id}`}))`);
    const purpose = input.purpose ?? "stage";
    const skill = await resolveSkill(tx, input.skill);
    const stage: ProgressStepKey | null = input.stage ?? null;
    if (purpose === "stage") {
      if (stage === null || !(TEXT_STAGES as readonly string[]).includes(stage)) {
        throw unsupportedSkill("Skills run here on the idea, research and script stages only.");
      }
      const produces = skill.meta.produces?.type;
      if (
        produces === undefined ||
        !(TEXT_SKILL_OUTPUT_TYPES as readonly string[]).includes(produces)
      ) {
        throw unsupportedSkill(
          `${skill.name} does not write text (a script, ideas, an analysis or research).`,
        );
      }
    } else if (input.draftId === undefined) {
      throw validationFailed([{ path: "draftId", message: "A draft run names its draft" }]);
    }
    const [running] = await tx
      .select({ total: count() })
      .from(studioRuns)
      .where(
        and(
          eq(studioRuns.workspaceId, project.workspaceId),
          eq(studioRuns.kind, "skill"),
          inArray(studioRuns.status, [...ACTIVE_STUDIO_RUN_STATUSES]),
        ),
      );
    if ((running?.total ?? 0) >= STUDIO_LIMITS.activeSkillRunsPerWorkspace) {
      throw conflict(
        `A workspace runs at most ${STUDIO_LIMITS.activeSkillRunsPerWorkspace} skill runs at a time. Wait for one to finish.`,
      );
    }
    await checkProjectCap(tx, project.id);
    const contextArtifactIds = await contextArtifacts(tx, project.id, input.contextArtifactIds);
    const author = actorColumns(actor);
    const [row] = await tx
      .insert(studioRuns)
      .values({
        studioProjectId: project.id,
        workspaceId: project.workspaceId,
        kind: "skill",
        skill: { name: skill.name, version: skill.version },
        stage,
        tool: STUDIO_SKILL_TOOL,
        args: {
          purpose,
          ...(input.instruction === undefined ? {} : { instruction: input.instruction }),
          contextArtifactIds,
        },
        executor: "agent",
        skillDraftId: input.draftId ?? null,
        requestedVia: input.requestedVia ?? "ui",
        conversationId: input.conversationId ?? null,
        requestedByUser: author.userId,
        requestedByToken: author.tokenId,
      })
      .returning();
    if (row === undefined) throw new Error("the skill run was not inserted");
    const queued = await enqueueStudioJob(tx, row, {
      type: "studio.run_skill",
      payload: {
        workspaceId: row.workspaceId,
        studioProjectId: row.studioProjectId,
        runId: row.id,
        purpose,
        ...(stage === null ? {} : { stage }),
        skill: { name: skill.name, version: skill.version },
        ...(input.draftId === undefined ? {} : { draftId: input.draftId }),
        ...(input.instruction === undefined ? {} : { instruction: input.instruction }),
        contextArtifactIds,
      },
    });
    await changes.run(tx, queued);
    return mapped(tx, queued);
  }

  /** The run an earlier request with `clientRequestId` made in the project, or null. */
  async function byClientRequest(tx: Executor, studioProjectId: string, clientRequestId: string) {
    const [row] = await tx
      .select()
      .from(studioRuns)
      .where(
        and(
          eq(studioRuns.studioProjectId, studioProjectId),
          eq(studioRuns.clientRequestId, clientRequestId),
        ),
      );
    return row ?? null;
  }

  /** A queued or running tool run of `tool` with the same args on the same source, or null. */
  async function activeDuplicate(tx: Executor, input: StartRunInput, args: JsonObject) {
    if (input.sourceId === undefined) return null;
    const rows = await tx
      .select()
      .from(studioRuns)
      .where(
        and(
          eq(studioRuns.studioProjectId, input.studioProjectId),
          eq(studioRuns.sourceId, input.sourceId),
          eq(studioRuns.tool, input.tool),
          eq(studioRuns.kind, "tool"),
          eq(studioRuns.executor, "agent"),
          inArray(studioRuns.status, [...ACTIVE_STUDIO_RUN_STATUSES]),
        ),
      )
      .orderBy(desc(studioRuns.createdAt));
    const wanted = canonicalJson(args);
    return rows.find((row) => canonicalJson(row.args) === wanted) ?? null;
  }

  async function start(input: StartRunInput, actor: StudioActor, tx: Transaction) {
    const project = await writableProject(tx, input.studioProjectId);
    // One request at a time per project, so two identical requests never both create a run.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`studio.runs:${project.id}`}))`);
    if (input.clientRequestId !== undefined) {
      const earlier = await byClientRequest(tx, project.id, input.clientRequestId);
      if (earlier !== null) return { run: await mapped(tx, earlier), reused: true };
    }
    const args = parseToolArgs(input.tool, input.args ?? {});
    if (args.success) {
      const duplicate = await activeDuplicate(tx, input, args.data as JsonObject);
      if (duplicate !== null) return { run: await mapped(tx, duplicate), reused: true };
    }
    await checkProjectCap(tx, project.id);
    if (input.retryOf !== undefined) {
      const earlier = await getRow(input.retryOf, tx);
      if (earlier === null || earlier.studioProjectId !== project.id) {
        throw validationFailed([
          { path: "retryOf", message: "No run with that id in this project" },
        ]);
      }
    }
    const run = await create(input, actor, tx, {
      clientRequestId: input.clientRequestId ?? null,
      retryOf: input.retryOf ?? null,
      data:
        input.followUps === undefined || input.followUps.length === 0
          ? {}
          : { followUps: input.followUps },
    });
    return { run, reused: false };
  }

  async function create(
    input: CreateRunInput,
    actor: StudioActor,
    tx: Transaction,
    extra: Partial<Pick<StudioRunRow, "clientRequestId" | "retryOf" | "data">> = {},
  ) {
    const project = await writableProject(tx, input.studioProjectId);
    const args = parseToolArgs(input.tool, input.args ?? {});
    if (!args.success) {
      throw validationFailed(
        issueDetails(args.error).map((issue) => ({ ...issue, path: `args.${issue.path}` })),
      );
    }
    const target = await resolveTarget(tx, project, input.tool, input.sourceId);
    const author = actorColumns(actor);
    const [row] = await tx
      .insert(studioRuns)
      .values({
        studioProjectId: project.id,
        workspaceId: project.workspaceId,
        sourceId: input.sourceId ?? null,
        stage: input.stage ?? toolRegistry[input.tool].stage,
        tool: input.tool,
        args: args.data as JsonObject,
        executor: "agent",
        requestedVia: input.requestedVia ?? "ui",
        conversationId: input.conversationId ?? null,
        requestedByUser: author.userId,
        requestedByToken: author.tokenId,
        ...extra,
      })
      .returning();
    if (row === undefined) throw new Error("the run was not inserted");
    const { jobId } = await executor.enqueue(tx, row, target);
    const queued =
      jobId === null
        ? row
        : ((
            await tx.update(studioRuns).set({ jobId }).where(eq(studioRuns.id, row.id)).returning()
          )[0] ?? row);
    await changes.run(tx, queued);
    return mapped(tx, queued);
  }

  return {
    create: (input, actor, tx) =>
      tx === undefined
        ? transaction(db, (own) => create(input, actor, own))
        : create(input, actor, tx),

    start: (input, actor) => transaction(db, (tx) => start(input, actor, tx)),

    runSkill: (input, actor, tx) =>
      tx === undefined
        ? transaction(db, (own) => runSkill(input, actor, own))
        : runSkill(input, actor, tx),

    review: (analysisRunId, actor, options = {}, tx = undefined) =>
      tx === undefined
        ? transaction(db, (own) => review(analysisRunId, actor, options, own))
        : review(analysisRunId, actor, options, tx),

    async record(input, actor) {
      if (actor.kind === "token" && (actor.jobId ?? null) !== null) {
        throw forbidden("A job token cannot record runs.");
      }
      return transaction(db, async (tx) => {
        const project = await writableProject(tx, input.studioProjectId);
        if (input.sourceId !== undefined) {
          const [source] = await tx
            .select({ id: studioSources.id })
            .from(studioSources)
            .where(
              and(
                eq(studioSources.id, input.sourceId),
                eq(studioSources.studioProjectId, project.id),
              ),
            );
          if (source === undefined) {
            throw validationFailed([
              { path: "sourceId", message: "No source with that id in this project" },
            ]);
          }
        }
        const patch: RunStatePatch = {
          status: input.status,
          ...(input.summary === undefined ? {} : { summary: input.summary }),
          ...(input.data === undefined ? {} : { data: input.data }),
          ...(input.error === undefined ? {} : { error: { ...input.error, retryable: false } }),
          ...(input.startedAt === undefined ? {} : { startedAt: new Date(input.startedAt) }),
          ...(input.finishedAt === undefined ? {} : { finishedAt: new Date(input.finishedAt) }),
        };
        if (input.runId !== undefined) {
          const row = await getRow(input.runId, tx);
          if (row === null || row.studioProjectId !== project.id || row.executor !== "external") {
            throw runNotFound();
          }
          const current =
            input.model === undefined || input.model === row.model
              ? row
              : ((
                  await tx
                    .update(studioRuns)
                    .set({ model: input.model })
                    .where(eq(studioRuns.id, row.id))
                    .returning()
                )[0] ?? row);
          return { run: await mapped(tx, await applyPatch(tx, current, patch)), created: false };
        }
        const author = actorColumns(actor);
        const [inserted] = await tx
          .insert(studioRuns)
          .values({
            studioProjectId: project.id,
            workspaceId: project.workspaceId,
            sourceId: input.sourceId ?? null,
            stage: input.stage ?? null,
            tool: input.tool,
            args: input.args ?? {},
            executor: "external",
            status: "queued",
            requestedVia: input.requestedVia ?? "mcp",
            requestedByUser: author.userId,
            requestedByToken: author.tokenId,
            model: input.model ?? null,
          })
          .returning();
        if (inserted === undefined) throw new Error("the run was not inserted");
        return { run: await mapped(tx, await applyPatch(tx, inserted, patch)), created: true };
      });
    },

    async update(runId, patch, tx) {
      const run = async (own: Transaction) => {
        const [row] = await own
          .select()
          .from(studioRuns)
          .where(eq(studioRuns.id, runId))
          .for("update");
        if (row === undefined) return null;
        return mapped(own, await applyPatch(own, row, patch));
      };
      if (!IdSchema.safeParse(runId).success) return null;
      return tx === undefined ? transaction(db, run) : run(tx);
    },

    async cancel(runId, _actor) {
      const run = await cancelOne(runId);
      // Cancelling an analysis also cancels the review queued after it.
      const children = await db
        .select({ id: studioRuns.id })
        .from(studioRuns)
        .where(
          and(
            eq(studioRuns.parentRunId, runId),
            inArray(studioRuns.status, [...ACTIVE_STUDIO_RUN_STATUSES]),
          ),
        );
      for (const child of children) {
        await cancelOne(child.id);
      }
      return run;
    },

    async retryNow(runId, _actor) {
      return transaction(db, async (tx) => {
        const row = await getRow(runId, tx);
        if (row === null) throw runNotFound();
        await writableProject(tx, row.studioProjectId);
        const [job] =
          row.status === "queued" && row.jobId !== null
            ? await tx.select().from(jobs).where(eq(jobs.id, row.jobId)).for("update")
            : [];
        const waiting =
          job !== undefined &&
          job.notBefore !== null &&
          job.notBefore.getTime() > ctx.clock.now().getTime();
        // The jobs service clears `not_before` and wakes the dispatcher once this commits.
        if (!waiting || ctx.jobs === null || (await ctx.jobs.releaseNow(tx, job.id)) === null) {
          throw conflict("The run does not wait for a retry.");
        }
        await changes.run(tx, row);
        return mapped(tx, row);
      });
    },

    async get(runId) {
      const row = await getRow(runId);
      if (row === null) return null;
      const project = await findProjectRow(db, row.studioProjectId);
      if (project === null) throw projectNotFound();
      const [run, artifacts, log] = await Promise.all([
        mapped(db, row),
        loadArtifacts(db, eq(studioArtifacts.runId, row.id)),
        row.jobId === null
          ? []
          : db
              .select({ data: jobEvents.data })
              .from(jobEvents)
              .where(and(eq(jobEvents.jobId, row.jobId), eq(jobEvents.kind, "log")))
              .orderBy(desc(jobEvents.seq))
              .limit(STUDIO_LIMITS.logLines),
      ]);
      return {
        run,
        artifacts,
        log: log
          .map((event) => (typeof event.data.message === "string" ? event.data.message : ""))
          .reverse(),
      };
    },

    getRow,

    async findByJob(jobId, from = db) {
      if (!IdSchema.safeParse(jobId).success) return null;
      const [row] = await from.select().from(studioRuns).where(eq(studioRuns.jobId, jobId));
      return row ?? null;
    },
  };
}
