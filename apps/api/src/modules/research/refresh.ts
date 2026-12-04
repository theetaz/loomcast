import {
  RESEARCH_BREAKOUT_OUTLIER,
  RESEARCH_BREAKOUT_WINDOW_DAYS,
  RESEARCH_BREAKOUTS_PER_LISTING,
} from "@loomcast/contracts";
import {
  type ResearchAccountRow,
  type ResearchVideoRow,
  researchAccounts,
  researchScans,
  researchTasks,
  researchVideos,
} from "@loomcast/db";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, ne, type SQL, sql } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { HttpError } from "../../lib/errors";
import { STUDIO_SYSTEM_ACTOR } from "../studio/actor";
import { localDay, researchLimits, tasksDue } from "./budget";
import type { ResearchContext } from "./context";
import { plannedRefreshAt } from "./pages";
import type { ScansService } from "./scans";
import type { TasksService } from "./tasks";

const DAY_MS = 24 * 60 * 60_000;
const ACTIVE_SCAN = ["listing", "extracting", "reporting"] as const;
const ACTIVE_TASK = ["queued", "running"] as const;

/** What a page's extraction policy asks for after a listing. */
export interface RefreshPicks {
  posts: ResearchVideoRow[];
  depth: "quick" | "full";
}

/** What one sweep did. */
export interface RefreshSweep {
  /** Pages whose refresh was queued. */
  refreshed: number;
  /** Due pages left for a later sweep: today's listings cap is used up. */
  held: number;
}

export interface RefreshService {
  /**
   * The posts a fresh listing of `page` extracts under its policy (spec 6d): `breakouts` (the
   * default) picks posts at outlier 3 or more posted in the last 30 days and not extracted yet, at
   * full depth; `all_new` the posts the listing added, at quick depth; `manual` none. At most 20
   * a listing, best first; images, text, unavailable posts and posts without a link are left out.
   */
  picks(
    executor: Executor,
    page: ResearchAccountRow,
    newPostIds: readonly string[],
  ): Promise<RefreshPicks>;
  /**
   * `research.refresh` (hourly): for one workspace or all, every active page whose
   * `nextRefreshAt` is due gets a refresh scan (a listing, then its policy's extractions), as many
   * as today's listings cap leaves room for, most overdue first; the rest stay due. A page already
   * being listed or scanned is left alone; an archived workspace is skipped. Each refreshed page's
   * `nextRefreshAt` moves one cadence ahead (±20%), so a listing that fails waits for its next turn.
   */
  sweep(input?: { workspaceId?: string | undefined }): Promise<RefreshSweep>;
  /**
   * Queues the policy's extractions after a listing that is not part of a scan (a page's first
   * listing); a scan's listing is followed by the scan. Answers the extractions queued.
   */
  afterListing(
    tx: Transaction,
    task: { scanId: string | null; accountId: string; createdBy: string | null },
    posts: readonly { id: string; created: boolean }[],
  ): Promise<number>;
}

export function createRefreshService(
  ctx: ResearchContext,
  scans: Pick<ScansService, "refresh">,
  tasks: Pick<TasksService, "queue">,
): RefreshService {
  const { db, clock } = ctx;

  /** Posts a policy may extract at all. */
  const extractable = (page: ResearchAccountRow): SQL[] => [
    eq(researchVideos.accountId, page.id),
    eq(researchVideos.extractStatus, "none"),
    eq(researchVideos.availability, "ok"),
    isNotNull(researchVideos.url),
    sql`coalesce(${researchVideos.kind}, 'video') not in ('image', 'text')`,
  ];

  async function picks(
    executor: Executor,
    page: ResearchAccountRow,
    newPostIds: readonly string[],
  ): Promise<RefreshPicks> {
    switch (page.extractPolicy) {
      case "breakouts": {
        const since = new Date(clock.now().getTime() - RESEARCH_BREAKOUT_WINDOW_DAYS * DAY_MS);
        const posts = await executor
          .select()
          .from(researchVideos)
          .where(
            and(
              ...extractable(page),
              gte(researchVideos.outlierScore, RESEARCH_BREAKOUT_OUTLIER),
              gte(sql`coalesce(${researchVideos.postedAt}, ${researchVideos.firstSeenAt})`, since),
            ),
          )
          .orderBy(
            desc(researchVideos.outlierScore),
            desc(researchVideos.views),
            asc(researchVideos.id),
          )
          .limit(RESEARCH_BREAKOUTS_PER_LISTING);
        return { posts, depth: "full" };
      }
      case "all_new": {
        if (newPostIds.length === 0) return { posts: [], depth: "quick" };
        const posts = await executor
          .select()
          .from(researchVideos)
          .where(and(...extractable(page), inArray(researchVideos.id, [...newPostIds])))
          .orderBy(
            sql`coalesce(${researchVideos.postedAt}, ${researchVideos.firstSeenAt}) desc`,
            asc(researchVideos.id),
          )
          .limit(RESEARCH_BREAKOUTS_PER_LISTING);
        return { posts, depth: "quick" };
      }
      default:
        return { posts: [], depth: "quick" };
    }
  }

  /** Whether the page is being listed or scanned already. */
  async function busy(tx: Transaction, pageId: string): Promise<boolean> {
    const [scan] = await tx
      .select({ id: researchScans.id })
      .from(researchScans)
      .where(
        and(eq(researchScans.accountId, pageId), inArray(researchScans.status, [...ACTIVE_SCAN])),
      )
      .limit(1);
    if (scan !== undefined) return true;
    const [listing] = await tx
      .select({ id: researchTasks.id })
      .from(researchTasks)
      .where(
        and(
          eq(researchTasks.accountId, pageId),
          eq(researchTasks.kind, "list"),
          inArray(researchTasks.status, [...ACTIVE_TASK]),
        ),
      )
      .limit(1);
    return listing !== undefined;
  }

  /** Refreshes one due page; answers whether a refresh was queued. */
  async function refreshPage(pageId: string): Promise<boolean> {
    return transaction(db, async (tx) => {
      const now = clock.now();
      const [page] = await tx
        .select()
        .from(researchAccounts)
        .where(eq(researchAccounts.id, pageId))
        .for("update");
      if (
        page === undefined ||
        page.status !== "active" ||
        page.nextRefreshAt === null ||
        page.nextRefreshAt.getTime() > now.getTime()
      ) {
        return false;
      }
      if (await busy(tx, page.id)) return false;
      try {
        await scans.refresh(page.id, STUDIO_SYSTEM_ACTOR, { interactive: false, tx });
      } catch (error) {
        if (error instanceof HttpError && error.status < 500) {
          ctx.logger.warn({ err: error, pageId }, "research refresh refused");
          return false;
        }
        throw error;
      }
      await tx
        .update(researchAccounts)
        .set({ nextRefreshAt: plannedRefreshAt(page.refreshCadence, now, ctx.random) })
        .where(eq(researchAccounts.id, page.id));
      return true;
    });
  }

  async function sweepWorkspace(workspaceId: string, result: RefreshSweep) {
    const workspace = await ctx.workspace(db, workspaceId);
    if (workspace === null || workspace.archived) return;
    const now = clock.now();
    // Facebook pages take pasted links only: they are never listed on a schedule.
    await db
      .update(researchAccounts)
      .set({ nextRefreshAt: null })
      .where(
        and(
          eq(researchAccounts.workspaceId, workspaceId),
          eq(researchAccounts.platform, "facebook"),
          isNotNull(researchAccounts.nextRefreshAt),
        ),
      );
    const due = await db
      .select({ id: researchAccounts.id })
      .from(researchAccounts)
      .where(
        and(
          eq(researchAccounts.workspaceId, workspaceId),
          eq(researchAccounts.status, "active"),
          ne(researchAccounts.refreshCadence, "manual"),
          ne(researchAccounts.platform, "facebook"),
          lte(researchAccounts.nextRefreshAt, now),
        ),
      )
      .orderBy(asc(researchAccounts.nextRefreshAt), asc(researchAccounts.id));
    if (due.length === 0) return;
    const limits = await researchLimits(db, workspaceId);
    const day = localDay(now, workspace.timeZone);
    let room =
      limits.listingsPerDay - (await tasksDue(db, workspaceId, "list", day.start, day.end));
    for (const page of due) {
      if (room <= 0) {
        result.held += 1;
        continue;
      }
      if (await refreshPage(page.id)) {
        result.refreshed += 1;
        room -= 1;
      }
    }
  }

  return {
    picks,

    async sweep(input = {}) {
      const result: RefreshSweep = { refreshed: 0, held: 0 };
      const workspaceIds =
        input.workspaceId !== undefined
          ? [input.workspaceId]
          : (
              await db
                .selectDistinct({ id: researchAccounts.workspaceId })
                .from(researchAccounts)
                .where(
                  and(
                    eq(researchAccounts.status, "active"),
                    lte(researchAccounts.nextRefreshAt, clock.now()),
                  ),
                )
            ).map((row) => row.id);
      for (const workspaceId of workspaceIds) await sweepWorkspace(workspaceId, result);
      return result;
    },

    async afterListing(tx, task, posts) {
      if (task.scanId !== null) return 0;
      const [page] = await tx
        .select()
        .from(researchAccounts)
        .where(eq(researchAccounts.id, task.accountId));
      if (page === undefined || page.status !== "active") return 0;
      const chosen = await picks(
        tx,
        page,
        posts.filter((post) => post.created).map((post) => post.id),
      );
      let queued = 0;
      for (const post of chosen.posts) {
        const created = await tasks.queue(tx, {
          kind: "extract",
          page,
          post,
          args: { depth: chosen.depth },
          interactive: false,
          createdBy: task.createdBy,
        });
        if (created !== null) queued += 1;
      }
      return queued;
    },
  };
}
