import {
  ACTIVE_STUDIO_RUN_STATUSES,
  type ChatModelId,
  ChatModelIdSchema,
  type ItemPreview,
  isRunnableTool,
  type PostFormat,
  type ProgressStepKey,
  ProgressStepKeySchema,
  STUDIO_LIMITS,
  STUDIO_REVIEW_LABEL,
  type StudioArtifact,
  type StudioArtifactDetail,
  type StudioComment,
  type StudioNote,
  type StudioProject,
  type StudioProjectCounts,
  type StudioRun,
  type StudioRunSummary,
  type StudioRunWait,
  StudioRunWarningSchema,
  type StudioSource,
  type StudioStageReview,
  studioPipelineStage,
  toolRegistry,
} from "@loomcast/contracts";
import {
  type AssetRow,
  assets,
  contentItems,
  devices,
  type JobRow,
  jobs,
  type StudioArtifactRow,
  type StudioCommentRow,
  type StudioNoteRow,
  type StudioProjectRow,
  type StudioReviewRow,
  type StudioRunRow,
  type StudioSourceRow,
  studioArtifacts,
  studioComments,
  studioNotes,
  studioProjectItems,
  studioRuns,
  studioSources,
} from "@loomcast/db";
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  type SQL,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import type { Executor } from "../../lib/db";
import { toAsset } from "../assets/mappers";
import { selectItems } from "../content/queries";
import { type ActorNames, loadActorNames, toActorRef } from "./actor";
import { OFFLINE_LIVE, type RunLive } from "./live";
import { mergeReported, reportedSteps } from "./reported";

/** A tool's label for buttons and rows: the registry's for a runnable tool, else its id. */
export function toolLabel(tool: string): string {
  return isRunnableTool(tool) ? toolRegistry[tool].label : tool;
}

const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => date?.toISOString() ?? null;

/** A run's label: "Eye review" for a review, the skill's name for a skill run, else the tool's. */
export function runLabel(row: Pick<StudioRunRow, "kind" | "tool" | "skill">): string {
  if (row.kind === "review") return STUDIO_REVIEW_LABEL;
  if (row.kind === "skill" && row.skill !== null) return row.skill.name;
  return toolLabel(row.tool);
}

export function toStudioRunSummary(row: StudioRunRow): StudioRunSummary {
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    sourceId: row.sourceId,
    stage: (row.stage as StudioRunSummary["stage"]) ?? null,
    tool: row.tool,
    toolLabel: runLabel(row),
    executor: row.executor,
    status: row.status,
    progress: row.progress ?? null,
    createdAt: iso(row.createdAt),
    startedAt: isoOrNull(row.startedAt),
    finishedAt: isoOrNull(row.finishedAt),
  };
}

/** The ids of each project's linked items, primary (lowest position) first. */
export async function linkedItemIds(
  executor: Executor,
  projectIds: readonly string[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>(projectIds.map((id) => [id, []]));
  if (projectIds.length === 0) return result;
  const rows = await executor
    .select({ projectId: studioProjectItems.studioProjectId, itemId: studioProjectItems.itemId })
    .from(studioProjectItems)
    .where(inArray(studioProjectItems.studioProjectId, [...projectIds]))
    .orderBy(
      asc(studioProjectItems.position),
      asc(studioProjectItems.createdAt),
      asc(studioProjectItems.itemId),
    );
  for (const row of rows) {
    result.get(row.projectId)?.push(row.itemId);
  }
  return result;
}

/** How many rows of `table` each project has, as a map. */
async function countsBy(
  executor: Executor,
  table: typeof studioSources | typeof studioNotes,
  projectIds: readonly string[],
): Promise<Map<string, number>> {
  const rows = await executor
    .select({ projectId: table.studioProjectId, total: count() })
    .from(table)
    .where(inArray(table.studioProjectId, [...projectIds]))
    .groupBy(table.studioProjectId);
  return new Map(rows.map((row) => [row.projectId, row.total]));
}

async function projectCounts(
  executor: Executor,
  projectIds: readonly string[],
): Promise<Map<string, StudioProjectCounts>> {
  const ids = [...projectIds];
  const [sources, notes, runs, artifacts, comments] = await Promise.all([
    countsBy(executor, studioSources, ids),
    countsBy(executor, studioNotes, ids),
    executor
      .select({
        projectId: studioRuns.studioProjectId,
        total: count(),
        active: sql<number>`count(*) filter (where ${inArray(studioRuns.status, [
          ...ACTIVE_STUDIO_RUN_STATUSES,
        ])})`.mapWith(Number),
      })
      .from(studioRuns)
      .where(inArray(studioRuns.studioProjectId, ids))
      .groupBy(studioRuns.studioProjectId),
    executor
      .select({ projectId: studioArtifacts.studioProjectId, total: count() })
      .from(studioArtifacts)
      .where(inArray(studioArtifacts.studioProjectId, ids))
      .groupBy(studioArtifacts.studioProjectId),
    executor
      .select({ projectId: studioComments.studioProjectId, total: count() })
      .from(studioComments)
      .where(and(inArray(studioComments.studioProjectId, ids), isNull(studioComments.resolvedAt)))
      .groupBy(studioComments.studioProjectId),
  ]);
  const runsBy = new Map(runs.map((row) => [row.projectId, row]));
  const artifactsBy = new Map(artifacts.map((row) => [row.projectId, row.total]));
  const commentsBy = new Map(comments.map((row) => [row.projectId, row.total]));
  return new Map(
    ids.map((id) => [
      id,
      {
        sources: sources.get(id) ?? 0,
        runs: runsBy.get(id)?.total ?? 0,
        activeRuns: runsBy.get(id)?.active ?? 0,
        artifacts: artifactsBy.get(id) ?? 0,
        notes: notes.get(id) ?? 0,
        openComments: commentsBy.get(id) ?? 0,
      },
    ]),
  );
}

/** Each project's newest queued or running run. */
async function activeRuns(
  executor: Executor,
  projectIds: readonly string[],
): Promise<Map<string, StudioRunRow>> {
  const rows = await executor
    .select()
    .from(studioRuns)
    .where(
      and(
        inArray(studioRuns.studioProjectId, [...projectIds]),
        inArray(studioRuns.status, [...ACTIVE_STUDIO_RUN_STATUSES]),
      ),
    )
    .orderBy(desc(studioRuns.createdAt), desc(studioRuns.id));
  const result = new Map<string, StudioRunRow>();
  for (const row of rows) {
    if (!result.has(row.studioProjectId)) result.set(row.studioProjectId, row);
  }
  return result;
}

/** Each project's newest ready image artifact, the cover when it has no primary item preview. */
async function imageCovers(
  executor: Executor,
  projectIds: readonly string[],
): Promise<Map<string, ItemPreview>> {
  const rows = await executor
    .select({ projectId: studioArtifacts.studioProjectId, assetId: studioArtifacts.assetId })
    .from(studioArtifacts)
    .innerJoin(assets, eq(assets.id, studioArtifacts.assetId))
    .where(
      and(
        inArray(studioArtifacts.studioProjectId, [...projectIds]),
        eq(studioArtifacts.kind, "image"),
        isNotNull(studioArtifacts.assetId),
        eq(assets.status, "ready"),
      ),
    )
    .orderBy(desc(studioArtifacts.createdAt), desc(studioArtifacts.id));
  const result = new Map<string, ItemPreview>();
  for (const row of rows) {
    if (row.assetId !== null && !result.has(row.projectId)) {
      result.set(row.projectId, { assetId: row.assetId, type: "image" });
    }
  }
  return result;
}

/**
 * Projects as listed: their stages (with reported statuses merged in), current stage and health,
 * linked items, the primary item's format and preview, counts and the run in progress.
 */
export async function toStudioProjects(
  executor: Executor,
  rows: readonly StudioProjectRow[],
): Promise<StudioProject[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const items = await linkedItemIds(executor, ids);
  const primaryIds = [...new Set([...items.values()].flatMap((list) => list.slice(0, 1)))];
  const [primaries, counts, running, covers, reports] = await Promise.all([
    primaryIds.length === 0
      ? []
      : selectItems(executor).where(inArray(contentItems.id, primaryIds)),
    projectCounts(executor, ids),
    activeRuns(executor, ids),
    imageCovers(executor, ids),
    reportedSteps(executor, primaryIds),
  ]);
  const primaryBy = new Map(primaries.map((item) => [item.id, item]));
  return rows.map((row) => {
    const itemIds = items.get(row.id) ?? [];
    const primary = itemIds[0] === undefined ? undefined : primaryBy.get(itemIds[0]);
    const pipeline = mergeReported(
      row.pipeline,
      itemIds[0] === undefined ? undefined : reports.get(itemIds[0]),
    );
    const run = running.get(row.id);
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      title: row.title,
      brief: row.brief,
      status: row.status,
      pipeline,
      ...studioPipelineStage(pipeline),
      recipe: row.recipe ?? null,
      seriesId: row.seriesId,
      itemIds,
      format: (primary?.format as PostFormat | undefined) ?? null,
      cover: primary?.preview ?? covers.get(row.id) ?? null,
      localPath: row.localPath,
      conversationId: row.conversationId,
      counts: counts.get(row.id) ?? {
        sources: 0,
        runs: 0,
        activeRuns: 0,
        artifacts: 0,
        notes: 0,
        openComments: 0,
      },
      activeRun: run === undefined ? null : toStudioRunSummary(run),
      plan: row.plan ?? null,
      createdVia: row.createdVia,
      createdBy: row.createdBy,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
      archivedAt: isoOrNull(row.archivedAt),
    };
  });
}

export function toStudioSource(row: StudioSourceRow): StudioSource {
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
    facts: row.facts,
    createdAt: iso(row.createdAt),
  };
}

const RunWarningsSchema = z.array(StudioRunWarningSchema).max(STUDIO_LIMITS.warnings);

/** The warnings a tool reported in `data.warnings`; anything malformed reads as none. */
function runWarnings(data: StudioRunRow["data"]): StudioRun["warnings"] {
  const parsed = RunWarningsSchema.safeParse(data.warnings);
  return parsed.success ? parsed.data : [];
}

/** What a run's row does not hold: the device that took it and why it waits. */
export interface RunLiveFields {
  device: StudioRun["device"];
  wait: StudioRunWait | null;
}

export function toStudioRun(
  row: StudioRunRow,
  artifactCount: number,
  names: ActorNames,
  live: RunLiveFields = { device: null, wait: null },
): StudioRun {
  return {
    ...toStudioRunSummary(row),
    workspaceId: row.workspaceId,
    kind: row.kind,
    args: row.args,
    summary: row.summary,
    data: row.data,
    error: row.error ?? null,
    jobId: row.jobId,
    deviceId: row.deviceId,
    device: live.device,
    skill: row.skill === null ? null : { name: row.skill.name, version: row.skill.version ?? null },
    wait: live.wait,
    attempt: row.attempt,
    retryOf: row.retryOf,
    parentRunId: row.parentRunId,
    warnings: runWarnings(row.data),
    requestedVia: row.requestedVia,
    requestedBy: toActorRef({ userId: row.requestedByUser, tokenId: row.requestedByToken }, names),
    conversationId: row.conversationId,
    model: chatModelOf(row.model),
    artifactCount,
  };
}

/** UTF-8 size of an artifact's text, selected beside the row so the text itself can stay behind. */
export const artifactTextBytes = sql<number | null>`octet_length(${studioArtifacts.text})`.mapWith(
  (value: unknown) => (value === null ? null : Number(value)),
);

export function toStudioArtifact(
  row: Omit<StudioArtifactRow, "text">,
  textBytes: number | null,
  asset: AssetRow | null,
  names: ActorNames,
): StudioArtifact {
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    runId: row.runId,
    sourceId: row.sourceId,
    kind: row.kind,
    role: row.role,
    stage: ProgressStepKeySchema.safeParse(row.stage).success
      ? (row.stage as ProgressStepKey)
      : null,
    title: row.title,
    hasText: textBytes !== null,
    textBytes,
    asset: asset === null ? null : toAsset(asset),
    origin: row.origin,
    pinned: row.pinned,
    position: row.position,
    model: chatModelOf(row.model),
    createdBy: toActorRef({ userId: row.createdByUser, tokenId: row.createdByToken }, names),
    createdAt: iso(row.createdAt),
  };
}

/** A stored chat model id, or null for none or one the registry no longer knows. */
export function chatModelOf(value: string | null | undefined): ChatModelId | null {
  const parsed = ChatModelIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function toStudioArtifactDetail(
  row: StudioArtifactRow,
  asset: AssetRow | null,
  names: ActorNames,
): StudioArtifactDetail {
  const textBytes = row.text === null ? null : Buffer.byteLength(row.text, "utf8");
  return { ...toStudioArtifact(row, textBytes, asset, names), text: row.text };
}

export function toStudioNote(row: StudioNoteRow, names: ActorNames): StudioNote {
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    title: row.title,
    bodyMd: row.bodyMd,
    pinned: row.pinned,
    author: toActorRef({ userId: row.authorUser, tokenId: row.authorToken }, names),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function toStudioComment(row: StudioCommentRow, names: ActorNames): StudioComment {
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    target: { type: row.targetType, id: row.targetId },
    body: row.body,
    author: toActorRef({ userId: row.authorUser, tokenId: row.authorToken }, names),
    resolvedAt: isoOrNull(row.resolvedAt),
    createdAt: iso(row.createdAt),
  };
}

export function toStudioReview(row: StudioReviewRow, names: ActorNames): StudioStageReview {
  return {
    id: row.id,
    studioProjectId: row.studioProjectId,
    stage: row.stage as StudioStageReview["stage"],
    round: row.round,
    state: row.state,
    summary: row.summary,
    artifactIds: row.artifactIds,
    requestedBy: toActorRef({ userId: row.requestedByUser, tokenId: row.requestedByToken }, names),
    requestedAt: iso(row.requestedAt),
    decidedBy:
      row.decidedAt === null ? null : toActorRef({ userId: row.decidedBy, tokenId: null }, names),
    decidedAt: isoOrNull(row.decidedAt),
    decisionNote: row.decisionNote,
  };
}

/** Reviews with the names of who asked and who decided, in the order given. */
export async function toStudioReviews(
  executor: Executor,
  rows: readonly StudioReviewRow[],
): Promise<StudioStageReview[]> {
  const names = await loadActorNames(executor, [
    ...rows.map((row) => ({ userId: row.requestedByUser, tokenId: row.requestedByToken })),
    ...rows.map((row) => ({ userId: row.decidedBy, tokenId: null })),
  ]);
  return rows.map((row) => toStudioReview(row, names));
}

/** Artifacts without their text, with their assets and authors: pinned first, then oldest first. */
export async function loadArtifacts(
  executor: Executor,
  where: SQL | undefined,
): Promise<StudioArtifact[]> {
  const { text: _text, ...columns } = getTableColumns(studioArtifacts);
  const rows = await executor
    .select({ artifact: columns, textBytes: artifactTextBytes, asset: assets })
    .from(studioArtifacts)
    .leftJoin(assets, eq(assets.id, studioArtifacts.assetId))
    .where(where)
    .orderBy(
      desc(studioArtifacts.pinned),
      asc(studioArtifacts.createdAt),
      asc(studioArtifacts.role),
      asc(studioArtifacts.position),
      asc(studioArtifacts.id),
    );
  const names = await loadActorNames(
    executor,
    rows.map(({ artifact }) => ({
      userId: artifact.createdByUser,
      tokenId: artifact.createdByToken,
    })),
  );
  return rows.map(({ artifact, textBytes, asset }) =>
    toStudioArtifact(artifact, textBytes, asset, names),
  );
}

/**
 * Why a queued run waits: no job yet (no agent ever took it), a retry's backoff, else what the
 * devices module says about its job. Null for any run that is not queued, and for external runs.
 */
export function runWait(
  row: StudioRunRow,
  job: JobRow | undefined,
  live: RunLive,
): StudioRunWait | null {
  if (row.status !== "queued" || row.executor !== "agent") return null;
  if (job === undefined) return { reason: "no_agent" };
  if (job.notBefore !== null && job.notBefore.getTime() > live.clock.now().getTime()) {
    return { reason: "backoff", retryAt: job.notBefore.toISOString() };
  }
  return live.capacity.waitFor(job);
}

/** The device rows of `ids`, by id. */
async function deviceNames(
  executor: Executor,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({ id: devices.id, name: devices.name })
    .from(devices)
    .where(inArray(devices.id, [...new Set(ids)]));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** The jobs of the queued runs among `rows`, by id. */
async function queuedJobs(
  executor: Executor,
  rows: readonly StudioRunRow[],
): Promise<Map<string, JobRow>> {
  const ids = rows.flatMap((row) =>
    row.status === "queued" && row.jobId !== null ? [row.jobId] : [],
  );
  if (ids.length === 0) return new Map();
  const found = await executor.select().from(jobs).where(inArray(jobs.id, ids));
  return new Map(found.map((job) => [job.id, job]));
}

/**
 * Runs with their artifact counts, requesters, devices and wait reasons, in the order given.
 * `live` says which devices are online and why jobs wait; without it every device reads offline.
 */
export async function toStudioRuns(
  executor: Executor,
  rows: readonly StudioRunRow[],
  live: RunLive = OFFLINE_LIVE,
): Promise<StudioRun[]> {
  if (rows.length === 0) return [];
  const counts = await executor
    .select({ runId: studioArtifacts.runId, total: count() })
    .from(studioArtifacts)
    .where(
      inArray(
        studioArtifacts.runId,
        rows.map((row) => row.id),
      ),
    )
    .groupBy(studioArtifacts.runId);
  const countBy = new Map(counts.map((row) => [row.runId, row.total]));
  const names = await loadActorNames(
    executor,
    rows.map((row) => ({ userId: row.requestedByUser, tokenId: row.requestedByToken })),
  );
  const [deviceBy, jobBy] = await Promise.all([
    deviceNames(
      executor,
      rows.flatMap((row) => (row.deviceId === null ? [] : [row.deviceId])),
    ),
    queuedJobs(executor, rows),
  ]);
  const online = live.presence.connectedDevices();
  return rows.map((row) => {
    const name = row.deviceId === null ? undefined : deviceBy.get(row.deviceId);
    const device =
      row.deviceId === null || name === undefined
        ? null
        : { id: row.deviceId, name, online: online.has(row.deviceId) };
    const job = row.jobId === null ? undefined : jobBy.get(row.jobId);
    return toStudioRun(row, countBy.get(row.id) ?? 0, names, {
      device,
      wait: runWait(row, job, live),
    });
  });
}
