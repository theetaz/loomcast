import {
  type ContentProgress,
  completeSteps,
  type PipelineState,
  type ProgressChangesRequested,
  type ProgressReport,
  type ProgressReportOutcome,
  progressStage,
  type Review,
} from "@loomcast/contracts";
import {
  assets,
  type ContentProgressRow,
  contentItems,
  contentProgress,
  type Database,
  reviews,
} from "@loomcast/db";
import { and, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import { afterCommit, type Executor, transaction } from "../../lib/db";

export interface ProgressServiceDeps {
  db: Database;
  bus: EventBus;
}

export interface ProgressReportResult {
  itemId: string;
  outcome: ProgressReportOutcome;
  /** The revision now stored for the item, or null when it has none. */
  revision: number | null;
}

export interface ProgressService {
  /** Stores reports for items of one workspace; each item's outcome, in the order given. */
  report(workspaceId: string, reports: readonly ProgressReport[]): Promise<ProgressReportResult[]>;
  /** Every item of the workspace with progress, most recently updated first. */
  list(workspaceId: string): Promise<ContentProgress[]>;
  /** One item's progress, or null when none was reported. */
  get(itemId: string): Promise<ContentProgress | null>;
  /**
   * After a review: a request for changes on a reported item moves its card back to the script,
   * so the fresh progress is published (`content.progress.updated`). Other decisions and items
   * without a report publish nothing.
   */
  reviewed(review: Pick<Review, "itemId" | "decision">): Promise<void>;
}

interface ItemFields {
  title: string;
  state: PipelineState;
}

/** The item's newest request for changes, if it has one. */
export interface ChangesRequestFields {
  id: string;
  comment: string | null;
  createdAt: Date;
}

/**
 * The request for changes that overrides the report: only while the item is still at the script
 * and the request is newer than the stored report. Both times are the server's (`updatedAt`, not
 * the producer's `reportedAt`), so a newer stored report clears it.
 */
function changesRequestedOf(
  row: ContentProgressRow,
  item: ItemFields,
  request: ChangesRequestFields | null,
): ProgressChangesRequested | null {
  if (request === null || item.state !== "script" || request.createdAt <= row.updatedAt) {
    return null;
  }
  return {
    reviewId: request.id,
    comment: request.comment ?? "",
    requestedAt: request.createdAt.toISOString(),
  };
}

/**
 * The API's view of a stored report. A request for changes newer than the report puts the card
 * under `script` and idle; the reported steps are returned as they are.
 */
export function toContentProgress(
  row: ContentProgressRow,
  item: ItemFields,
  request: ChangesRequestFields | null = null,
): ContentProgress {
  const steps = completeSteps(row.steps);
  const changesRequested = changesRequestedOf(row, item, request);
  const { stage, health } = changesRequested
    ? { stage: "script" as const, health: "idle" as const }
    : progressStage(steps);
  return {
    itemId: row.itemId,
    workspaceId: row.workspaceId,
    title: item.title,
    itemState: item.state,
    source: row.source,
    path: row.path,
    style: row.style,
    steps,
    checks: row.checks,
    previewAssetId: row.previewAssetId,
    revision: row.revision,
    inferred: row.inferred,
    stage,
    health,
    changesRequested,
    reportedAt: row.reportedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The fields a report sets, for storing and for comparing with what is stored. */
function fieldsOf(report: ProgressReport) {
  return {
    source: report.source,
    path: report.path,
    style: report.style,
    steps: report.steps,
    checks: report.checks,
    previewAssetId: report.previewAssetId,
    revision: report.revision,
    inferred: report.inferred,
    reportedAt: new Date(report.reportedAt),
  };
}

function sameContent(row: ContentProgressRow, report: ProgressReport): boolean {
  const stored = {
    source: row.source,
    path: row.path,
    style: row.style,
    steps: completeSteps(row.steps),
    checks: row.checks,
    previewAssetId: row.previewAssetId,
    inferred: row.inferred,
  };
  const given = {
    source: report.source,
    path: report.path,
    style: report.style,
    steps: completeSteps(report.steps),
    checks: report.checks,
    previewAssetId: report.previewAssetId,
    inferred: report.inferred,
  };
  return canonical(stored) === canonical(given);
}

/** JSON with object keys sorted, because Postgres `jsonb` does not keep the order they were written in. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : inner,
  );
}

/** Stored progress with the item's title and state and its newest request for changes. */
async function readJoined(executor: Executor, where: SQL | undefined) {
  const lastRequest = executor
    .select({ id: reviews.id, comment: reviews.comment, createdAt: reviews.createdAt })
    .from(reviews)
    .where(and(eq(reviews.itemId, contentProgress.itemId), eq(reviews.decision, "request_changes")))
    .orderBy(desc(reviews.createdAt), desc(reviews.id))
    .limit(1)
    .as("last_request");
  const rows = await executor
    .select({
      row: contentProgress,
      title: contentItems.title,
      state: contentItems.state,
      requestId: lastRequest.id,
      requestComment: lastRequest.comment,
      requestedAt: lastRequest.createdAt,
    })
    .from(contentProgress)
    .innerJoin(contentItems, eq(contentItems.id, contentProgress.itemId))
    .leftJoinLateral(lastRequest, sql`true`)
    .where(where)
    .orderBy(desc(contentProgress.updatedAt), desc(contentProgress.itemId));
  return rows.map(({ row, title, state, requestId, requestComment, requestedAt }) =>
    toContentProgress(
      row,
      { title, state },
      requestId === null || requestedAt === null
        ? null
        : { id: requestId, comment: requestComment, createdAt: requestedAt },
    ),
  );
}

export function createProgressService(deps: ProgressServiceDeps): ProgressService {
  const { db, bus } = deps;

  async function get(itemId: string): Promise<ContentProgress | null> {
    const [found] = await readJoined(db, eq(contentProgress.itemId, itemId));
    return found ?? null;
  }

  return {
    async report(workspaceId, reports) {
      const ids = [...new Set(reports.map((report) => report.itemId))];
      const previewIds = [...new Set(reports.flatMap((report) => report.previewAssetId ?? []))];
      return transaction(db, async (tx) => {
        const items = new Map(
          (
            await tx
              .select({ id: contentItems.id, title: contentItems.title, state: contentItems.state })
              .from(contentItems)
              .where(and(eq(contentItems.workspaceId, workspaceId), inArray(contentItems.id, ids)))
          ).map((item) => [item.id, item]),
        );
        const stored = new Map(
          (
            await tx
              .select()
              .from(contentProgress)
              .where(inArray(contentProgress.itemId, ids))
              .for("update")
          ).map((row) => [row.itemId, row]),
        );
        const previews = new Map(
          previewIds.length === 0
            ? []
            : (
                await tx
                  .select({ id: assets.id, itemId: assets.itemId, status: assets.status })
                  .from(assets)
                  .where(inArray(assets.id, previewIds))
              ).map((asset) => [asset.id, asset]),
        );

        const results: ProgressReportResult[] = [];
        for (const report of reports) {
          const item = items.get(report.itemId);
          const current = stored.get(report.itemId);
          if (item === undefined) {
            results.push({ itemId: report.itemId, outcome: "not_found", revision: null });
            continue;
          }
          if (report.previewAssetId !== null) {
            const preview = previews.get(report.previewAssetId);
            if (preview?.itemId !== item.id || preview.status !== "ready") {
              results.push({
                itemId: item.id,
                outcome: "invalid_preview",
                revision: current?.revision ?? null,
              });
              continue;
            }
          }
          if (current !== undefined && report.revision <= current.revision) {
            const outcome = sameContent(current, report) ? "unchanged" : "stale";
            results.push({ itemId: item.id, outcome, revision: current.revision });
            continue;
          }
          const values = fieldsOf(report);
          const [row] = await tx
            .insert(contentProgress)
            .values({ itemId: item.id, workspaceId, ...values })
            // The database's clock, like the reviews' `created_at` it is compared with.
            .onConflictDoUpdate({
              target: contentProgress.itemId,
              set: { ...values, updatedAt: sql`now()` },
            })
            .returning();
          if (row === undefined) {
            throw new Error("progress upsert returned no row");
          }
          stored.set(item.id, row);
          const progress = toContentProgress(row, item);
          afterCommit(tx, () =>
            bus.publish({ type: "content.progress.updated", payload: { progress } }),
          );
          results.push({ itemId: item.id, outcome: "stored", revision: row.revision });
        }
        return results;
      });
    },

    list(workspaceId) {
      return readJoined(db, eq(contentProgress.workspaceId, workspaceId));
    },

    get,

    async reviewed(review) {
      if (review.decision !== "request_changes") return;
      const progress = await get(review.itemId);
      if (progress === null) return;
      bus.publish({ type: "content.progress.updated", payload: { progress } });
    },
  };
}
