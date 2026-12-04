import {
  type ActorRef,
  type AssetMimeType,
  type CreateStudioCommentRequest,
  type CreateStudioNoteRequest,
  type CreateStudioProjectRequest,
  type CreateStudioSourceRequest,
  emptyStudioPipeline,
  IdSchema,
  isRunnableTool,
  isStudioSourceUrl,
  type JobError,
  type JsonObject,
  normalizeReferenceUrl,
  type OffsetPage,
  type PageStudioProjectsQuery,
  type ProgressStepKey,
  parseToolArgs,
  type RunnableTool,
  type RunnableToolDefinition,
  type SetStudioPipelineRequest,
  STUDIO_LIMITS,
  type StudioArtifact,
  type StudioArtifactDetail,
  type StudioArtifactKind,
  type StudioArtifactOrigin,
  type StudioComment,
  type StudioCreatedVia,
  type StudioNote,
  type StudioProject,
  type StudioProjectDetail,
  type StudioRequestedVia,
  type StudioRun,
  type StudioRunDetail,
  type StudioRunProgress,
  type StudioRunStatus,
  type StudioRunSummary,
  type StudioSource,
  StudioSourceFactsSchema,
  studioPipelineStage,
  type ToolRunTarget,
  toolRegistry,
  type UpdateStudioNoteRequest,
  type UpdateStudioProjectRequest,
  type UploadInstructions,
} from "@loomcast/contracts";
import {
  type AssetRow,
  apiTokens,
  assets,
  contentItems,
  type Database,
  jobEvents,
  type StudioArtifactRow,
  type StudioCommentRow,
  type StudioNoteRow,
  type StudioProjectRow,
  type StudioRunRow,
  type StudioSourceRow,
  studioArtifacts,
  studioComments,
  studioNotes,
  studioProjectItems,
  studioProjects,
  studioRuns,
  studioSources,
  users,
  workspaces,
} from "@loomcast/db";
import { and, asc, count, desc, eq, ilike, inArray, isNull, max, or, type SQL } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import { afterCommit, type Executor, type Transaction, transaction } from "../../lib/db";
import { conflict, forbidden, HttpError, notFound, validationFailed } from "../../lib/errors";
import { toAsset } from "../assets/mappers";
import type { AssetActor, AssetsService } from "../assets/service";
import type { RunExecutor } from "./executor";

// Temporary stand-ins for workstream A's studio service (A3–A10, branch studio/a), written against
// the db tables so the tool runs, their job hooks and the studio MCP tools work before A's service
// merges. The types and method signatures match A's `StudioService` (`createStudioService` in
// `modules/studio/service.ts`) for the methods B calls.
//
// TODO(A): when A's service merges, replace `seamStudioService(deps)` with `studioServiceFor(deps)`
// (MCP tools) and `createStudioService(...).runs` (job hooks), import the types below from
// `modules/studio` (`StudioActor`, `RunStatePatch`, `CreateRunInput`, `RecordRunInput`,
// `AddArtifactInput`, `UploadArtifactInput`, `AddedArtifact`, `CreateProjectOptions`,
// `CreateProjectResult`, `UpdateNoteOptions`, `RunExecutor`), and delete this file. Known
// simplifications here: reported stages are not merged into the pipeline, a skill is only stored as
// the recipe, the cover is null, comment targets are not checked, and listing filters in memory.

/** TODO(A): `StudioActor` in `modules/studio/actor.ts`. */
export type StudioActor =
  | { kind: "user"; userId: string }
  | { kind: "token"; tokenId: string; userId: string; jobId?: string | null }
  | { kind: "system" };

/** TODO(A): `RunStatePatch` in `modules/studio/runs.ts`. */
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

/** TODO(A): `CreateRunInput` in `modules/studio/runs.ts`. */
export interface CreateRunInput {
  studioProjectId: string;
  tool: RunnableTool;
  args?: JsonObject;
  sourceId?: string;
  stage?: ProgressStepKey;
  requestedVia?: StudioRequestedVia;
  conversationId?: string;
}

/** TODO(A): `RecordRunInput` in `modules/studio/runs.ts`. */
export interface RecordRunInput {
  studioProjectId: string;
  runId?: string;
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
  requestedVia?: StudioRequestedVia;
}

/** TODO(A): `AddArtifactInput` in `modules/studio/artifacts.ts`. */
export interface AddArtifactInput {
  studioProjectId: string;
  runId?: string;
  sourceId?: string;
  kind: StudioArtifactKind;
  role: string;
  title: string;
  text: string;
  position?: number;
  origin?: StudioArtifactOrigin;
}

/** TODO(A): `UploadArtifactInput` in `modules/studio/artifacts.ts`. */
export interface UploadArtifactInput {
  studioProjectId: string;
  runId?: string;
  sourceId?: string;
  kind?: StudioArtifactKind;
  role?: string;
  title?: string;
  filename: string;
  mime: AssetMimeType;
  bytes: number;
  sha256: string;
  position?: number;
  origin?: StudioArtifactOrigin;
}

/** TODO(A): `AddedArtifact` in `modules/studio/artifacts.ts`. */
export interface AddedArtifact {
  artifact: StudioArtifact;
  upload: UploadInstructions | null;
  created: boolean;
}

/** TODO(A): `CreateProjectOptions` in `modules/studio/projects.ts`. */
export interface CreateProjectOptions {
  via?: StudioCreatedVia;
  localPath?: string;
  conversationId?: string;
}

/** TODO(A): `CreateProjectResult` in `modules/studio/projects.ts`. */
export interface CreateProjectResult {
  project: StudioProject;
  sourceId: string | null;
  created: boolean;
}

/** TODO(A): `UpdateNoteOptions` in `modules/studio/notes.ts`. */
export interface UpdateNoteOptions {
  ownOnly?: boolean;
}

/** TODO(A): `RunsService` in `modules/studio/runs.ts`. */
export interface SeamRunsService {
  create(input: CreateRunInput, actor: StudioActor, tx?: Transaction): Promise<StudioRun>;
  record(input: RecordRunInput, actor: StudioActor): Promise<{ run: StudioRun; created: boolean }>;
  update(runId: string, patch: RunStatePatch, tx?: Transaction): Promise<StudioRun | null>;
  cancel(runId: string, actor: StudioActor): Promise<StudioRun>;
  get(runId: string): Promise<StudioRunDetail | null>;
  getRow(runId: string, executor?: Executor): Promise<StudioRunRow | null>;
  findByJob(jobId: string, executor?: Executor): Promise<StudioRunRow | null>;
}

/** The part of A's `StudioService` that B calls, with A's signatures. */
export interface SeamStudioService {
  projects: {
    page(
      workspaceId: string,
      query: PageStudioProjectsQuery,
    ): Promise<OffsetPage<StudioProject> | null>;
    create(
      workspaceId: string,
      input: CreateStudioProjectRequest,
      actor: StudioActor,
      options?: CreateProjectOptions,
    ): Promise<CreateProjectResult>;
    get(id: string, executor?: Executor): Promise<StudioProject | null>;
    detail(id: string): Promise<StudioProjectDetail | null>;
    update(
      id: string,
      input: UpdateStudioProjectRequest,
      actor: StudioActor,
    ): Promise<StudioProject>;
    archive(id: string, actor: StudioActor): Promise<StudioProject>;
    restore(id: string, actor: StudioActor): Promise<StudioProject>;
  };
  pipeline: {
    set(id: string, input: SetStudioPipelineRequest, actor: StudioActor): Promise<StudioProject>;
  };
  sources: {
    create(
      studioProjectId: string,
      input: CreateStudioSourceRequest,
      actor: StudioActor,
    ): Promise<{ source: StudioSource; created: boolean }>;
  };
  runs: SeamRunsService;
  artifacts: {
    add(input: AddArtifactInput, actor: StudioActor): Promise<AddedArtifact>;
    upload(input: UploadArtifactInput, actor: StudioActor): Promise<AddedArtifact>;
    finalize(id: string, actor: StudioActor): Promise<StudioArtifact>;
    get(id: string): Promise<StudioArtifactDetail | null>;
  };
  notes: {
    create(
      studioProjectId: string,
      input: CreateStudioNoteRequest,
      actor: StudioActor,
    ): Promise<StudioNote>;
    update(
      id: string,
      input: UpdateStudioNoteRequest,
      actor: StudioActor,
      options?: UpdateNoteOptions,
    ): Promise<StudioNote>;
  };
  comments: {
    create(
      studioProjectId: string,
      input: CreateStudioCommentRequest,
      actor: StudioActor,
    ): Promise<StudioComment>;
  };
  items: {
    link(studioProjectId: string, itemId: string, actor: StudioActor): Promise<StudioProject>;
  };
}

export interface SeamStudioDeps {
  db: Database;
  bus: EventBus;
  /** Needed for file artifacts only. */
  assets?: AssetsService;
  /** Without one, runs stay `queued`, as in A's service. */
  runExecutor?: RunExecutor;
}

// ------------------------------------------------------------------------------- mappers

const runNotFound = () => notFound("No studio run has that id.");
const projectNotFound = () => notFound("No studio project has that id.");
const artifactNotFound = () => notFound("No studio artifact has that id.");
const archivedProject = () =>
  conflict("The project is archived. Restore it before changing it.", {
    reason: "archived_project",
  });

function actorColumns(actor: StudioActor): { userId: string | null; tokenId: string | null } {
  if (actor.kind === "system") return { userId: null, tokenId: null };
  return { userId: actor.userId, tokenId: actor.kind === "token" ? actor.tokenId : null };
}

function assetActor(actor: StudioActor): AssetActor {
  if (actor.kind === "system") throw forbidden("The server does not upload artifacts.");
  return actor.kind === "user"
    ? { kind: "user", id: actor.userId, userId: actor.userId }
    : { kind: "token", id: actor.tokenId, userId: actor.userId, jobId: actor.jobId ?? null };
}

/** TODO(A): `toActorRef` in `modules/studio/actor.ts`. */
async function actorRef(
  executor: Executor,
  userId: string | null,
  tokenId: string | null,
): Promise<ActorRef> {
  if (tokenId !== null) {
    const [token] = await executor
      .select({ name: apiTokens.name, kind: apiTokens.kind })
      .from(apiTokens)
      .where(eq(apiTokens.id, tokenId));
    const label = token?.kind === "job" ? "Studio agent" : (token?.name ?? "Agent");
    return { kind: "agent", userId, label };
  }
  if (userId !== null) {
    const [user] = await executor
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId));
    return { kind: "user", userId, label: user?.name ?? "Someone" };
  }
  return { kind: "system", userId: null, label: "Loomcast" };
}

/** "Analyse" for a runnable tool, the id itself for any other catalogue tool. */
function toolLabel(tool: string): string {
  return isRunnableTool(tool) ? toolRegistry[tool].label : tool;
}

/** TODO(A): `toStudioRuns` in `modules/studio/mappers.ts`. */
async function toRun(executor: Executor, row: StudioRunRow): Promise<StudioRun> {
  const [counted] = await executor
    .select({ n: count() })
    .from(studioArtifacts)
    .where(eq(studioArtifacts.runId, row.id));
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    workspaceId: row.workspaceId,
    sourceId: row.sourceId,
    stage: (row.stage as ProgressStepKey | null) ?? null,
    tool: row.tool,
    toolLabel: toolLabel(row.tool),
    args: row.args,
    executor: row.executor,
    status: row.status,
    progress: row.progress ?? null,
    summary: row.summary,
    data: row.data,
    error: row.error ?? null,
    jobId: row.jobId,
    deviceId: row.deviceId,
    requestedVia: row.requestedVia,
    requestedBy: await actorRef(executor, row.requestedByUser, row.requestedByToken),
    conversationId: row.conversationId,
    artifactCount: counted?.n ?? 0,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

function runSummary(run: StudioRun): StudioRunSummary {
  return {
    id: run.id,
    studioProjectId: run.studioProjectId,
    sourceId: run.sourceId,
    stage: run.stage,
    tool: run.tool,
    toolLabel: run.toolLabel,
    executor: run.executor,
    status: run.status,
    progress: run.progress,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

/** TODO(A): `toStudioProjects` in `modules/studio/mappers.ts`. */
async function toProject(executor: Executor, row: StudioProjectRow): Promise<StudioProject> {
  const id = row.id;
  const items = await executor
    .select({ id: studioProjectItems.itemId })
    .from(studioProjectItems)
    .where(eq(studioProjectItems.studioProjectId, id))
    .orderBy(asc(studioProjectItems.position), asc(studioProjectItems.createdAt));
  const active = and(
    eq(studioRuns.studioProjectId, id),
    inArray(studioRuns.status, ["queued", "running"]),
  );
  const [activeRow] = await executor
    .select()
    .from(studioRuns)
    .where(active)
    .orderBy(desc(studioRuns.createdAt))
    .limit(1);
  const n = async (query: Promise<{ n: number }[]>) => (await query)[0]?.n ?? 0;
  const { stage, health } = studioPipelineStage(row.pipeline);
  return {
    id,
    workspaceId: row.workspaceId,
    title: row.title,
    brief: row.brief,
    status: row.status,
    pipeline: row.pipeline,
    stage,
    health,
    recipe: row.recipe ?? null,
    seriesId: row.seriesId,
    itemIds: items.map((item) => item.id),
    // TODO(A): the primary item's format and preview.
    format: null,
    cover: null,
    localPath: row.localPath,
    conversationId: row.conversationId,
    counts: {
      sources: await n(
        executor
          .select({ n: count() })
          .from(studioSources)
          .where(eq(studioSources.studioProjectId, id)),
      ),
      runs: await n(
        executor.select({ n: count() }).from(studioRuns).where(eq(studioRuns.studioProjectId, id)),
      ),
      activeRuns: await n(executor.select({ n: count() }).from(studioRuns).where(active)),
      artifacts: await n(
        executor
          .select({ n: count() })
          .from(studioArtifacts)
          .where(eq(studioArtifacts.studioProjectId, id)),
      ),
      notes: await n(
        executor
          .select({ n: count() })
          .from(studioNotes)
          .where(eq(studioNotes.studioProjectId, id)),
      ),
      openComments: await n(
        executor
          .select({ n: count() })
          .from(studioComments)
          .where(and(eq(studioComments.studioProjectId, id), isNull(studioComments.resolvedAt))),
      ),
    },
    activeRun: activeRow === undefined ? null : runSummary(await toRun(executor, activeRow)),
    createdVia: row.createdVia,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/** TODO(A): `toStudioSource` in `modules/studio/mappers.ts`. */
function toSource(row: StudioSourceRow): StudioSource {
  const facts = StudioSourceFactsSchema.safeParse(row.facts);
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    kind: row.kind,
    url: row.url,
    platform: row.platform,
    assetId: row.assetId,
    itemId: row.itemId,
    kbEntryId: row.kbEntryId,
    title: row.title,
    note: row.note,
    facts: facts.success ? facts.data : {},
    createdAt: row.createdAt.toISOString(),
  };
}

/** TODO(A): `toStudioArtifactDetail` in `modules/studio/mappers.ts`. */
async function toArtifactDetail(
  executor: Executor,
  row: StudioArtifactRow,
): Promise<StudioArtifactDetail> {
  let asset: AssetRow | undefined;
  if (row.assetId !== null) {
    [asset] = await executor.select().from(assets).where(eq(assets.id, row.assetId));
  }
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    runId: row.runId,
    sourceId: row.sourceId,
    kind: row.kind,
    role: row.role,
    title: row.title,
    hasText: row.text !== null,
    textBytes: row.text === null ? null : Buffer.byteLength(row.text, "utf8"),
    asset: asset === undefined ? null : toAsset(asset),
    origin: row.origin,
    pinned: row.pinned,
    position: row.position,
    createdBy: await actorRef(executor, row.createdByUser, row.createdByToken),
    createdAt: row.createdAt.toISOString(),
    text: row.text,
  };
}

async function toArtifact(executor: Executor, row: StudioArtifactRow): Promise<StudioArtifact> {
  const { text: _text, ...artifact } = await toArtifactDetail(executor, row);
  return artifact;
}

/** TODO(A): `toStudioNote` in `modules/studio/mappers.ts`. */
async function toNote(executor: Executor, row: StudioNoteRow): Promise<StudioNote> {
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    title: row.title,
    bodyMd: row.bodyMd,
    pinned: row.pinned,
    author: await actorRef(executor, row.authorUser, row.authorToken),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** TODO(A): `toStudioComment` in `modules/studio/mappers.ts`. */
async function toComment(executor: Executor, row: StudioCommentRow): Promise<StudioComment> {
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    target: { type: row.targetType, id: row.targetId },
    body: row.body,
    author: await actorRef(executor, row.authorUser, row.authorToken),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

// ------------------------------------------------------------------------------- service

function isTerminal(status: StudioRunStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

/** TODO(A): `patchValues` in `modules/studio/runs.ts` (the same rules). */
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

/** The facts of a run's `data` that describe its source, each checked on its own. */
function factsOf(data: JsonObject): Record<string, unknown> {
  const facts: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(StudioSourceFactsSchema.shape)) {
    if (!(key in data)) continue;
    const parsed = schema.safeParse(data[key]);
    if (parsed.success && parsed.data !== undefined) facts[key] = parsed.data;
  }
  return facts;
}

function safeFilename(name: string): string {
  const base =
    name
      .split(/[/\\]/)
      .at(-1)
      ?.replace(/[\t\n\r]/g, " ")
      .trim() ?? "";
  return base === "" || base === "." || base === ".." ? "source" : base.slice(0, 200);
}

function kindOfMime(mime: string): StudioArtifactKind {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
}

function defaultOrigin(run: StudioRunRow | null, actor: StudioActor): StudioArtifactOrigin {
  if (run !== null) return "run";
  return actor.kind === "user" ? "upload" : "agent";
}

/** An A-shaped studio service on the db tables. TODO(A): replace with `studioServiceFor(deps)`. */
export function seamStudioService(deps: SeamStudioDeps): SeamStudioService {
  const { db, bus } = deps;

  async function findProject(executor: Executor, id: string): Promise<StudioProjectRow | null> {
    if (!IdSchema.safeParse(id).success) return null;
    const [row] = await executor.select().from(studioProjects).where(eq(studioProjects.id, id));
    return row ?? null;
  }

  async function writable(tx: Transaction, id: string): Promise<StudioProjectRow> {
    const [row] = IdSchema.safeParse(id).success
      ? await tx.select().from(studioProjects).where(eq(studioProjects.id, id)).for("update")
      : [];
    if (row === undefined) throw projectNotFound();
    if (row.status === "archived") throw archivedProject();
    return row;
  }

  async function getRow(runId: string, executor: Executor = db): Promise<StudioRunRow | null> {
    if (!IdSchema.safeParse(runId).success) return null;
    const [row] = await executor.select().from(studioRuns).where(eq(studioRuns.id, runId));
    return row ?? null;
  }

  /** TODO(A): `StudioChanges` in `modules/studio/changes.ts`. */
  async function projectChanged(tx: Executor, id: string): Promise<StudioProject> {
    const row = await findProject(tx, id);
    if (row === null) throw projectNotFound();
    const project = await toProject(tx, row);
    afterCommit(tx, () => bus.publish({ type: "studio.project.updated", payload: { project } }));
    return project;
  }

  async function runChanged(tx: Executor, row: StudioRunRow): Promise<StudioRun> {
    const run = await toRun(tx, row);
    afterCommit(tx, () => bus.publish({ type: "studio.run.updated", payload: { run } }));
    if (row.status !== "running") {
      await projectChanged(tx, row.studioProjectId);
    }
    return run;
  }

  async function applyPatch(
    tx: Transaction,
    row: StudioRunRow,
    patch: RunStatePatch,
  ): Promise<StudioRunRow> {
    const values = patchValues(row, patch, new Date());
    const [updated] =
      Object.keys(values).length === 0
        ? [row]
        : await tx.update(studioRuns).set(values).where(eq(studioRuns.id, row.id)).returning();
    if (updated === undefined) throw runNotFound();
    if (updated.status === "succeeded" && row.status !== "succeeded" && updated.sourceId !== null) {
      const facts = factsOf(updated.data);
      const [source] = await tx
        .select({ facts: studioSources.facts })
        .from(studioSources)
        .where(eq(studioSources.id, updated.sourceId))
        .for("update");
      if (source !== undefined && Object.keys(facts).length > 0) {
        await tx
          .update(studioSources)
          .set({ facts: { ...source.facts, ...facts } })
          .where(eq(studioSources.id, updated.sourceId));
        const ids = { workspaceId: updated.workspaceId, studioProjectId: updated.studioProjectId };
        afterCommit(tx, () => bus.publish({ type: "studio.source.changed", payload: ids }));
      }
    }
    return updated;
  }

  async function resolveTarget(
    tx: Transaction,
    project: StudioProjectRow,
    tool: RunnableTool,
    sourceId: string | undefined,
  ): Promise<ToolRunTarget> {
    const definition: RunnableToolDefinition = toolRegistry[tool];
    if (definition.target === "none") {
      return { kind: "none" };
    }
    if (sourceId === undefined) {
      throw validationFailed([{ path: "sourceId", message: `${tool} runs on a source` }]);
    }
    const [source] = IdSchema.safeParse(sourceId).success
      ? await tx
          .select()
          .from(studioSources)
          .where(and(eq(studioSources.id, sourceId), eq(studioSources.studioProjectId, project.id)))
      : [];
    if (source === undefined) {
      throw validationFailed([
        { path: "sourceId", message: "No source with that id in this project" },
      ]);
    }
    if (source.kind === "link" && source.url !== null && isStudioSourceUrl(source.url)) {
      return { kind: "url", url: source.url };
    }
    if (source.kind === "upload" && source.assetId !== null) {
      const [asset] = await tx.select().from(assets).where(eq(assets.id, source.assetId));
      if (asset === undefined || asset.status !== "ready") {
        throw conflict("The source's file is not uploaded yet.");
      }
      return { kind: "asset", assetId: asset.id, filename: safeFilename(asset.filename) };
    }
    throw new HttpError(
      422,
      "unsupported_source",
      "Tools run on a link or an uploaded file. A Library item or a Knowledge reference cannot be run on yet.",
    );
  }

  /** TODO(A): `artifactTarget` in `modules/studio/artifacts.ts` (the same rules). */
  async function artifactTarget(
    tx: Transaction,
    studioProjectId: string,
    runId: string | undefined,
    actor: StudioActor,
  ): Promise<{ project: StudioProjectRow; run: StudioRunRow | null }> {
    const jobId = actor.kind === "token" ? (actor.jobId ?? null) : null;
    let run: StudioRunRow | null = null;
    if (runId !== undefined) {
      const row = await getRow(runId, tx);
      if (row === null || row.studioProjectId !== studioProjectId) {
        throw validationFailed([{ path: "runId", message: "No run with that id in this project" }]);
      }
      run = row;
    }
    if (jobId !== null) {
      if (run === null || run.jobId !== jobId) {
        throw forbidden("A job token may add artifacts to its own run only.");
      }
      const project = await findProject(tx, studioProjectId);
      if (project === null) throw projectNotFound();
      return { project, run };
    }
    return { project: await writable(tx, studioProjectId), run };
  }

  async function nextPosition(tx: Transaction, runId: string | null, role: string) {
    if (runId === null) return 0;
    const [row] = await tx
      .select({ top: max(studioArtifacts.position) })
      .from(studioArtifacts)
      .where(and(eq(studioArtifacts.runId, runId), eq(studioArtifacts.role, role)));
    const top = row?.top ?? null;
    return top === null ? 0 : top + 1;
  }

  function artifactChanged(tx: Executor, row: StudioArtifactRow): void {
    const payload = {
      workspaceId: row.workspaceId,
      studioProjectId: row.studioProjectId,
      artifactId: row.id,
    };
    afterCommit(tx, () => bus.publish({ type: "studio.artifact.changed", payload }));
  }

  async function insertArtifact(
    tx: Transaction,
    values: typeof studioArtifacts.$inferInsert,
  ): Promise<StudioArtifactRow> {
    const [row] = await tx.insert(studioArtifacts).values(values).returning();
    if (row === undefined) throw new Error("the artifact was not inserted");
    artifactChanged(tx, row);
    return row;
  }

  const runs: SeamRunsService = {
    async create(input, actor, outer) {
      const create = async (tx: Transaction) => {
        const project = await writable(tx, input.studioProjectId);
        const args = parseToolArgs(input.tool, input.args ?? {});
        if (!args.success) {
          throw validationFailed(
            args.error.issues.map((issue) => ({
              path: ["args", ...issue.path].join("."),
              message: issue.message,
            })),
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
        const { jobId } = (await deps.runExecutor?.enqueue(tx, row, target)) ?? { jobId: null };
        const [queued] =
          jobId === null
            ? [row]
            : await tx
                .update(studioRuns)
                .set({ jobId })
                .where(eq(studioRuns.id, row.id))
                .returning();
        return runChanged(tx, queued ?? row);
      };
      return outer === undefined ? transaction(db, create) : create(outer);
    },

    async record(input, actor) {
      if (actor.kind === "token" && (actor.jobId ?? null) !== null) {
        throw forbidden("A job token cannot record runs.");
      }
      return transaction(db, async (tx) => {
        const project = await writable(tx, input.studioProjectId);
        if (input.sourceId !== undefined) {
          const [source] = IdSchema.safeParse(input.sourceId).success
            ? await tx
                .select({ id: studioSources.id })
                .from(studioSources)
                .where(
                  and(
                    eq(studioSources.id, input.sourceId),
                    eq(studioSources.studioProjectId, project.id),
                  ),
                )
            : [];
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
          return { run: await runChanged(tx, await applyPatch(tx, row, patch)), created: false };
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
        return { run: await runChanged(tx, await applyPatch(tx, inserted, patch)), created: true };
      });
    },

    async update(runId, patch, outer) {
      const apply = async (tx: Transaction) => {
        const row = await getRow(runId, tx);
        if (row === null) return null;
        return runChanged(tx, await applyPatch(tx, row, patch));
      };
      return outer === undefined ? transaction(db, apply) : apply(outer);
    },

    async cancel(runId, _actor) {
      const row = await transaction(db, async (tx) => {
        const found = await getRow(runId, tx);
        if (found === null) throw runNotFound();
        await writable(tx, found.studioProjectId);
        return found;
      });
      if (isTerminal(row.status)) return toRun(db, row);
      await deps.runExecutor?.cancel(row);
      if (row.jobId === null) {
        return transaction(db, async (tx) =>
          runChanged(
            tx,
            await applyPatch(tx, row, {
              status: "cancelled",
              error: { code: "cancelled", message: "The run was cancelled.", retryable: true },
            }),
          ),
        );
      }
      return toRun(db, (await getRow(runId)) ?? row);
    },

    async get(runId) {
      const row = await getRow(runId);
      if (row === null) return null;
      const artifactRows = await db
        .select()
        .from(studioArtifacts)
        .where(eq(studioArtifacts.runId, row.id))
        .orderBy(asc(studioArtifacts.role), asc(studioArtifacts.position));
      const log =
        row.jobId === null
          ? []
          : await db
              .select({ data: jobEvents.data })
              .from(jobEvents)
              .where(and(eq(jobEvents.jobId, row.jobId), eq(jobEvents.kind, "log")))
              .orderBy(desc(jobEvents.seq))
              .limit(STUDIO_LIMITS.logLines);
      return {
        run: await toRun(db, row),
        artifacts: await Promise.all(artifactRows.map((artifact) => toArtifact(db, artifact))),
        log: log
          .map((event) => (typeof event.data.message === "string" ? event.data.message : ""))
          .reverse(),
      };
    },

    getRow,

    async findByJob(jobId, executor = db) {
      if (!IdSchema.safeParse(jobId).success) return null;
      const [row] = await executor.select().from(studioRuns).where(eq(studioRuns.jobId, jobId));
      return row ?? null;
    },
  };

  async function createSource(
    tx: Transaction,
    project: StudioProjectRow,
    input: CreateStudioSourceRequest,
    actor: StudioActor,
  ): Promise<{ row: StudioSourceRow; created: boolean }> {
    const base = {
      studioProjectId: project.id,
      workspaceId: project.workspaceId,
      createdBy: actorColumns(actor).userId,
    };
    let values: typeof studioSources.$inferInsert;
    if ("url" in input) {
      const { url, platform } = normalizeReferenceUrl(input.url);
      const [existing] = await tx
        .select()
        .from(studioSources)
        .where(and(eq(studioSources.studioProjectId, project.id), eq(studioSources.url, url)));
      if (existing !== undefined) return { row: existing, created: false };
      const title = url.replace(/^https:\/\/(www\.|m\.)?/, "").slice(0, STUDIO_LIMITS.sourceTitle);
      values = { ...base, kind: "link", url, platform, title };
    } else if ("assetId" in input) {
      const [asset] = IdSchema.safeParse(input.assetId).success
        ? await tx.select().from(assets).where(eq(assets.id, input.assetId))
        : [];
      if (
        asset === undefined ||
        asset.workspaceId !== project.workspaceId ||
        asset.kind !== "reference_media" ||
        asset.status !== "ready"
      ) {
        throw validationFailed([
          { path: "assetId", message: "Upload a reference_media file of this workspace first" },
        ]);
      }
      values = { ...base, kind: "upload", assetId: asset.id, title: input.title };
    } else {
      // TODO(A): Library item and Knowledge reference sources.
      throw validationFailed([{ path: "source", message: "Add a link or an uploaded file" }]);
    }
    const [row] = await tx.insert(studioSources).values(values).returning();
    if (row === undefined) throw new Error("the source was not inserted");
    const ids = { workspaceId: project.workspaceId, studioProjectId: project.id };
    afterCommit(tx, () => bus.publish({ type: "studio.source.changed", payload: ids }));
    return { row, created: true };
  }

  async function linkItem(tx: Transaction, project: StudioProjectRow, itemId: string) {
    const [item] = IdSchema.safeParse(itemId).success
      ? await tx
          .select({ id: contentItems.id })
          .from(contentItems)
          .where(
            and(eq(contentItems.id, itemId), eq(contentItems.workspaceId, project.workspaceId)),
          )
      : [];
    if (item === undefined) throw notFound("No content item has that id.");
    const [linked] = await tx
      .select()
      .from(studioProjectItems)
      .where(eq(studioProjectItems.itemId, itemId));
    if (linked !== undefined && linked.studioProjectId !== project.id) {
      throw conflict("The item belongs to another project.");
    }
    if (linked === undefined) {
      const [top] = await tx
        .select({ top: max(studioProjectItems.position) })
        .from(studioProjectItems)
        .where(eq(studioProjectItems.studioProjectId, project.id));
      const position = (top?.top ?? null) === null ? 0 : (top?.top ?? 0) + 1;
      await tx.insert(studioProjectItems).values({ studioProjectId: project.id, itemId, position });
    }
  }

  async function touch(tx: Transaction, id: string) {
    await tx.update(studioProjects).set({ updatedAt: new Date() }).where(eq(studioProjects.id, id));
  }

  return {
    projects: {
      async page(workspaceId, query) {
        const [workspace] = IdSchema.safeParse(workspaceId).success
          ? await db
              .select({ id: workspaces.id })
              .from(workspaces)
              .where(eq(workspaces.id, workspaceId))
          : [];
        if (workspace === undefined) return null;
        const status = query.status ?? "active";
        const conditions: (SQL | undefined)[] = [
          eq(studioProjects.workspaceId, workspaceId),
          status === "all" ? undefined : eq(studioProjects.status, status),
        ];
        if (query.q !== undefined) {
          const pattern = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`;
          conditions.push(
            or(ilike(studioProjects.title, pattern), ilike(studioProjects.brief, pattern)),
          );
        }
        const rows = await db
          .select()
          .from(studioProjects)
          .where(and(...conditions))
          .orderBy(desc(studioProjects.updatedAt), desc(studioProjects.id));
        const all = (await Promise.all(rows.map((row) => toProject(db, row)))).filter(
          (project) => query.stage === undefined || project.stage === query.stage,
        );
        const pageSize = query.pageSize ?? 20;
        const pageCount = Math.max(1, Math.ceil(all.length / pageSize));
        const page = Math.min(query.page ?? 1, pageCount);
        return {
          items: all.slice((page - 1) * pageSize, page * pageSize),
          total: all.length,
          page,
          pageSize,
          pageCount,
        };
      },

      async create(workspaceId, input, actor, options = {}) {
        return transaction(db, async (tx) => {
          const [workspace] = await tx
            .select({ archivedAt: workspaces.archivedAt })
            .from(workspaces)
            .where(eq(workspaces.id, workspaceId));
          if (workspace === undefined) throw notFound("Workspace not found.");
          if (workspace.archivedAt !== null) throw conflict("The workspace is archived.");
          if (options.localPath !== undefined) {
            const [existing] = await tx
              .select()
              .from(studioProjects)
              .where(
                and(
                  eq(studioProjects.workspaceId, workspaceId),
                  eq(studioProjects.localPath, options.localPath),
                ),
              );
            if (existing !== undefined) {
              return { project: await toProject(tx, existing), sourceId: null, created: false };
            }
          }
          const [row] = await tx
            .insert(studioProjects)
            .values({
              workspaceId,
              title: input.title,
              brief: input.brief ?? null,
              pipeline: emptyStudioPipeline(),
              recipe: input.skill ?? null,
              seriesId: input.seriesId ?? null,
              localPath: options.localPath ?? null,
              conversationId: options.conversationId ?? null,
              createdVia: options.via ?? "ui",
              createdBy: actorColumns(actor).userId,
            })
            .returning();
          if (row === undefined) throw new Error("the project was not inserted");
          let sourceId: string | null = null;
          if (input.source !== undefined) {
            sourceId = (await createSource(tx, row, input.source, actor)).row.id;
          }
          if (input.itemId !== undefined) {
            await linkItem(tx, row, input.itemId);
          }
          return { project: await projectChanged(tx, row.id), sourceId, created: true };
        });
      },

      async get(id, executor = db) {
        const row = await findProject(executor, id);
        return row === null ? null : toProject(executor, row);
      },

      async detail(id) {
        const row = await findProject(db, id);
        if (row === null) return null;
        const [sourceRows, runRows, artifactRows, noteRows, commentRows] = await Promise.all([
          db
            .select()
            .from(studioSources)
            .where(eq(studioSources.studioProjectId, id))
            .orderBy(asc(studioSources.createdAt)),
          db
            .select()
            .from(studioRuns)
            .where(eq(studioRuns.studioProjectId, id))
            .orderBy(desc(studioRuns.createdAt))
            .limit(STUDIO_LIMITS.runsPerDetail),
          db
            .select()
            .from(studioArtifacts)
            .where(eq(studioArtifacts.studioProjectId, id))
            .orderBy(desc(studioArtifacts.pinned), asc(studioArtifacts.createdAt)),
          db
            .select()
            .from(studioNotes)
            .where(eq(studioNotes.studioProjectId, id))
            .orderBy(desc(studioNotes.pinned), asc(studioNotes.createdAt)),
          db
            .select()
            .from(studioComments)
            .where(eq(studioComments.studioProjectId, id))
            .orderBy(asc(studioComments.createdAt)),
        ]);
        return {
          project: await toProject(db, row),
          sources: sourceRows.map(toSource),
          runs: await Promise.all(runRows.map((run) => toRun(db, run))),
          artifacts: await Promise.all(artifactRows.map((artifact) => toArtifact(db, artifact))),
          notes: await Promise.all(noteRows.map((note) => toNote(db, note))),
          comments: await Promise.all(commentRows.map((comment) => toComment(db, comment))),
          // TODO(A): the linked items as content items.
          items: [],
        };
      },

      async update(id, input, _actor) {
        return transaction(db, async (tx) => {
          await writable(tx, id);
          await tx
            .update(studioProjects)
            .set({
              ...(input.title === undefined ? {} : { title: input.title }),
              ...(input.brief === undefined ? {} : { brief: input.brief }),
              ...(input.status === undefined ? {} : { status: input.status }),
              ...(input.seriesId === undefined ? {} : { seriesId: input.seriesId }),
              ...(input.recipe === undefined ? {} : { recipe: input.recipe }),
              updatedAt: new Date(),
            })
            .where(eq(studioProjects.id, id));
          return projectChanged(tx, id);
        });
      },

      async archive(id, _actor) {
        return transaction(db, async (tx) => {
          const row = await findProject(tx, id);
          if (row === null) throw projectNotFound();
          if (row.status !== "archived") {
            await tx
              .update(studioProjects)
              .set({ status: "archived", archivedAt: new Date() })
              .where(eq(studioProjects.id, id));
          }
          return projectChanged(tx, id);
        });
      },

      async restore(id, _actor) {
        return transaction(db, async (tx) => {
          const row = await findProject(tx, id);
          if (row === null) throw projectNotFound();
          await tx
            .update(studioProjects)
            .set({ status: "active", archivedAt: null })
            .where(eq(studioProjects.id, id));
          return projectChanged(tx, id);
        });
      },
    },

    pipeline: {
      async set(id, input, _actor) {
        return transaction(db, async (tx) => {
          const row = await writable(tx, id);
          // TODO(A): refuse the status of a reported stage (409 `reported_stage`).
          const pipeline = row.pipeline.map((stage) => {
            const change = input.stages.find((update) => update.key === stage.key);
            if (change === undefined) return stage;
            return {
              ...stage,
              ...(change.status === undefined ? {} : { status: change.status }),
              ...(change.skill === undefined ? {} : { skill: change.skill }),
              ...(change.note === undefined ? {} : { note: change.note }),
            };
          });
          await tx
            .update(studioProjects)
            .set({ pipeline, updatedAt: new Date() })
            .where(eq(studioProjects.id, id));
          return projectChanged(tx, id);
        });
      },
    },

    sources: {
      async create(studioProjectId, input, actor) {
        return transaction(db, async (tx) => {
          const project = await writable(tx, studioProjectId);
          const { row, created } = await createSource(tx, project, input, actor);
          if (created) await touch(tx, project.id);
          return { source: toSource(row), created };
        });
      },
    },

    runs,

    artifacts: {
      async add(input, actor) {
        if (Buffer.byteLength(input.text, "utf8") > STUDIO_LIMITS.artifactText) {
          throw validationFailed(
            [{ path: "text", message: `At most ${STUDIO_LIMITS.artifactText} bytes` }],
            "The artifact's text is too large.",
          );
        }
        return transaction(db, async (tx) => {
          const { project, run } = await artifactTarget(
            tx,
            input.studioProjectId,
            input.runId,
            actor,
          );
          if (run !== null) {
            const [same] = await tx
              .select()
              .from(studioArtifacts)
              .where(
                and(
                  eq(studioArtifacts.runId, run.id),
                  eq(studioArtifacts.role, input.role),
                  eq(studioArtifacts.text, input.text),
                ),
              )
              .limit(1);
            if (same !== undefined) {
              return { artifact: await toArtifact(tx, same), upload: null, created: false };
            }
          }
          const author = actorColumns(actor);
          const row = await insertArtifact(tx, {
            studioProjectId: project.id,
            workspaceId: project.workspaceId,
            runId: run?.id ?? null,
            sourceId: input.sourceId ?? run?.sourceId ?? null,
            kind: input.kind,
            role: input.role,
            title: input.title,
            text: input.text,
            origin: input.origin ?? defaultOrigin(run, actor),
            position: input.position ?? (await nextPosition(tx, run?.id ?? null, input.role)),
            createdByUser: author.userId,
            createdByToken: author.tokenId,
          });
          return { artifact: await toArtifact(tx, row), upload: null, created: true };
        });
      },

      async upload(input, actor) {
        if (deps.assets === undefined) throw new Error("the studio seam has no assets service");
        const role = input.role ?? "upload";
        const { project, run } = await transaction(db, (tx) =>
          artifactTarget(tx, input.studioProjectId, input.runId, actor),
        );
        const { asset, upload } = await deps.assets.createUpload(
          {
            workspaceId: project.workspaceId,
            kind: "studio",
            filename: input.filename,
            mime: input.mime,
            bytes: input.bytes,
            sha256: input.sha256,
          },
          assetActor(actor),
        );
        return transaction(db, async (tx) => {
          if (run !== null) {
            const [same] = await tx
              .select()
              .from(studioArtifacts)
              .where(
                and(
                  eq(studioArtifacts.runId, run.id),
                  eq(studioArtifacts.role, role),
                  eq(studioArtifacts.assetId, asset.id),
                ),
              )
              .limit(1);
            if (same !== undefined) {
              return { artifact: await toArtifact(tx, same), upload, created: false };
            }
          }
          const author = actorColumns(actor);
          const row = await insertArtifact(tx, {
            studioProjectId: project.id,
            workspaceId: project.workspaceId,
            runId: run?.id ?? null,
            sourceId: input.sourceId ?? run?.sourceId ?? null,
            kind: input.kind ?? kindOfMime(input.mime),
            role,
            title: input.title ?? input.filename,
            assetId: asset.id,
            origin: input.origin ?? defaultOrigin(run, actor),
            position: input.position ?? (await nextPosition(tx, run?.id ?? null, role)),
            createdByUser: author.userId,
            createdByToken: author.tokenId,
          });
          return { artifact: await toArtifact(tx, row), upload, created: true };
        });
      },

      async finalize(id, actor) {
        if (deps.assets === undefined) throw new Error("the studio seam has no assets service");
        const row = await transaction(db, async (tx) => {
          const [found] = IdSchema.safeParse(id).success
            ? await tx.select().from(studioArtifacts).where(eq(studioArtifacts.id, id))
            : [];
          if (found === undefined) throw artifactNotFound();
          await artifactTarget(tx, found.studioProjectId, found.runId ?? undefined, actor);
          return found;
        });
        if (row.assetId !== null) {
          await deps.assets.finalize(row.assetId, {}, assetActor(actor));
        }
        return transaction(db, async (tx) => {
          artifactChanged(tx, row);
          return toArtifact(tx, row);
        });
      },

      async get(id) {
        if (!IdSchema.safeParse(id).success) return null;
        const [row] = await db.select().from(studioArtifacts).where(eq(studioArtifacts.id, id));
        return row === undefined ? null : toArtifactDetail(db, row);
      },
    },

    notes: {
      async create(studioProjectId, input, actor) {
        return transaction(db, async (tx) => {
          const project = await writable(tx, studioProjectId);
          const author = actorColumns(actor);
          const [row] = await tx
            .insert(studioNotes)
            .values({
              studioProjectId: project.id,
              title: input.title ?? null,
              bodyMd: input.bodyMd,
              pinned: input.pinned ?? false,
              authorUser: author.userId,
              authorToken: author.tokenId,
            })
            .returning();
          if (row === undefined) throw new Error("the note was not inserted");
          await touch(tx, project.id);
          const ids = { workspaceId: project.workspaceId, studioProjectId: project.id };
          afterCommit(tx, () => bus.publish({ type: "studio.note.changed", payload: ids }));
          return toNote(tx, row);
        });
      },

      async update(id, input, actor, options = {}) {
        return transaction(db, async (tx) => {
          const [note] = IdSchema.safeParse(id).success
            ? await tx.select().from(studioNotes).where(eq(studioNotes.id, id))
            : [];
          if (note === undefined) throw notFound("No studio note has that id.");
          const project = await writable(tx, note.studioProjectId);
          const author = actorColumns(actor);
          if (
            options.ownOnly === true &&
            (note.authorUser !== author.userId || note.authorToken !== author.tokenId)
          ) {
            throw forbidden("Only the note's author may change it.");
          }
          const [row] = await tx
            .update(studioNotes)
            .set({
              ...(input.title === undefined ? {} : { title: input.title }),
              ...(input.bodyMd === undefined ? {} : { bodyMd: input.bodyMd }),
              ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
              updatedAt: new Date(),
            })
            .where(eq(studioNotes.id, id))
            .returning();
          if (row === undefined) throw notFound("No studio note has that id.");
          const ids = { workspaceId: project.workspaceId, studioProjectId: project.id };
          afterCommit(tx, () => bus.publish({ type: "studio.note.changed", payload: ids }));
          return toNote(tx, row);
        });
      },
    },

    comments: {
      async create(studioProjectId, input, actor) {
        return transaction(db, async (tx) => {
          const project = await writable(tx, studioProjectId);
          const author = actorColumns(actor);
          const [row] = await tx
            .insert(studioComments)
            .values({
              studioProjectId: project.id,
              targetType: input.target.type,
              targetId: input.target.type === "project" ? null : (input.target.id ?? null),
              body: input.body,
              authorUser: author.userId,
              authorToken: author.tokenId,
            })
            .returning();
          if (row === undefined) throw new Error("the comment was not inserted");
          const ids = { workspaceId: project.workspaceId, studioProjectId: project.id };
          afterCommit(tx, () => bus.publish({ type: "studio.comment.changed", payload: ids }));
          return toComment(tx, row);
        });
      },
    },

    items: {
      async link(studioProjectId, itemId, _actor) {
        return transaction(db, async (tx) => {
          const project = await writable(tx, studioProjectId);
          await linkItem(tx, project, itemId);
          await touch(tx, project.id);
          return projectChanged(tx, project.id);
        });
      },
    },
  };
}
