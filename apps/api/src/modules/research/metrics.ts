import { ACTIVE_STUDIO_RUN_STATUSES, RESEARCH_METRICS_LIMITS } from "@loomcast/contracts";
import { researchAccounts, researchTasks, researchVideos } from "@loomcast/db";
import { and, asc, eq, exists, gte, inArray, isNotNull, lt, ne, not, sql } from "drizzle-orm";
import { transaction } from "../../lib/db";
import { localDay, metricsSettings, researchLimits, tasksDue } from "./budget";
import type { ResearchContext } from "./context";
import type { TasksService } from "./tasks";

// The numbers refresh (`research.metrics`, every 15 minutes): between a page's scheduled
// listings, its recent posts are listed again so their views, likes and comments stay fresh and
// each post's snapshots draw its curve. A workspace sets how often (`metricsRefreshMinutes`, 60 by
// default, 0 for off) and how far back a post counts as recent (`metricsWindowDays`, 30). Pages
// are refreshed stalest first, and these listings never take more than 80% of the daily listings
// cap, so scheduled and asked-for listings always have room. A numbers listing reads the newest
// 30 posts, leaves the page's next scheduled refresh alone, and is quiet in the activity feed
// unless it finds new posts or breakouts.

export interface MetricsSweep {
  workspaces: number;
  queued: number;
}

export interface MetricsService {
  /** Queues the numbers listings that are due, for one workspace or all. */
  sweep(input?: { workspaceId?: string | undefined }): Promise<MetricsSweep>;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export function createMetricsService(
  ctx: ResearchContext,
  tasks: Pick<TasksService, "queue">,
): MetricsService {
  const { db, clock } = ctx;

  async function sweepWorkspace(workspaceId: string): Promise<number> {
    return transaction(db, async (tx) => {
      const workspace = await ctx.workspace(tx, workspaceId);
      if (workspace === null || workspace.archived) return 0;
      const settings = await metricsSettings(tx, workspaceId);
      if (settings.refreshMinutes === 0) return 0;
      const now = clock.now();
      const day = localDay(now, workspace.timeZone);
      const limits = await researchLimits(tx, workspaceId);
      const used = await tasksDue(tx, workspaceId, "list", day.start, day.end);
      const room = Math.floor(limits.listingsPerDay * RESEARCH_METRICS_LIMITS.share) - used;
      if (room <= 0) return 0;
      const recentSince = new Date(now.getTime() - settings.windowDays * DAY_MS);
      const staleBefore = new Date(now.getTime() - settings.refreshMinutes * MINUTE_MS);
      const due = await tx
        .select()
        .from(researchAccounts)
        .where(
          and(
            eq(researchAccounts.workspaceId, workspaceId),
            eq(researchAccounts.status, "active"),
            // Facebook takes pasted links only; a page never listed waits for its first listing.
            ne(researchAccounts.platform, "facebook"),
            isNotNull(researchAccounts.lastListedAt),
            lt(researchAccounts.lastListedAt, staleBefore),
            exists(
              tx
                .select({ one: sql`1` })
                .from(researchVideos)
                .where(
                  and(
                    eq(researchVideos.accountId, researchAccounts.id),
                    gte(
                      sql`coalesce(${researchVideos.postedAt}, ${researchVideos.firstSeenAt})`,
                      recentSince,
                    ),
                  ),
                ),
            ),
            not(
              exists(
                tx
                  .select({ one: sql`1` })
                  .from(researchTasks)
                  .where(
                    and(
                      eq(researchTasks.accountId, researchAccounts.id),
                      eq(researchTasks.kind, "list"),
                      inArray(researchTasks.status, [...ACTIVE_STUDIO_RUN_STATUSES]),
                    ),
                  ),
              ),
            ),
          ),
        )
        .orderBy(asc(researchAccounts.lastListedAt), asc(researchAccounts.id))
        .limit(room);
      let queued = 0;
      for (const page of due) {
        const task = await tasks.queue(tx, {
          kind: "list",
          page,
          args: { scan: RESEARCH_METRICS_LIMITS.scanPosts },
          interactive: false,
          createdBy: null,
          purpose: "metrics",
        });
        if (task !== null) queued += 1;
      }
      return queued;
    });
  }

  return {
    async sweep(input = {}) {
      const workspaceIds =
        input.workspaceId !== undefined
          ? [input.workspaceId]
          : (
              await db
                .selectDistinct({ id: researchAccounts.workspaceId })
                .from(researchAccounts)
                .where(eq(researchAccounts.status, "active"))
            ).map((row) => row.id);
      const result: MetricsSweep = { workspaces: 0, queued: 0 };
      for (const workspaceId of workspaceIds) {
        try {
          const queued = await sweepWorkspace(workspaceId);
          result.workspaces += 1;
          result.queued += queued;
        } catch (error) {
          ctx.logger.warn({ err: error, workspaceId }, "research numbers refresh failed");
        }
      }
      return result;
    },
  };
}
