import {
  IdSchema,
  isStudioSourceUrl,
  type JobError,
  type JsonObject,
  type ProgressStepKey,
  parseToolArgs,
  type RunnableTool,
  type RunnableToolDefinition,
  STUDIO_LIMITS,
  type StudioRequestedVia,
  type StudioRun,
  type StudioRunDetail,
  type StudioRunProgress,
  type StudioRunStatus,
  TERMINAL_STUDIO_RUN_STATUSES,
  type ToolRunTarget,
  toolRegistry,
} from "@loomcast/contracts";
import {
  assets,
  jobEvents,
  type StudioProjectRow,
  type StudioRunRow,
  studioArtifacts,
  studioRuns,
  studioSources,
} from "@loomcast/db";
import { and, desc, eq } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { forbidden, HttpError, notFound, validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";
import { actorColumns, type StudioActor } from "./actor";
import type { StudioContext } from "./context";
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
  /** The run, its artifacts and the last lines of its job's log; or null. */
  get(runId: string): Promise<StudioRunDetail | null>;
  /** The run row, or null. */
  getRow(runId: string, executor?: Executor): Promise<StudioRunRow | null>;
  /** The run of a `tool.run` job, or null. */
  findByJob(jobId: string, executor?: Executor): Promise<StudioRunRow | null>;
}

const runNotFound = () => notFound("No studio run has that id.");

const unsupportedSource = (message: string) => new HttpError(422, "unsupported_source", message);

const isTerminal = (status: StudioRunStatus) =>
  (TERMINAL_STUDIO_RUN_STATUSES as readonly string[]).includes(status);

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

  async function create(input: CreateRunInput, actor: StudioActor, tx: Transaction) {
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
          return { run: await mapped(tx, await applyPatch(tx, row, patch)), created: false };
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
