import {
  RESEARCH_BREAKOUT_OUTLIER,
  type ResearchLandscape,
  type ResearchPage,
  type ResearchWeekChange,
} from "@loomcast/contracts";
import { researchAccountSnapshots, researchAccounts, researchVideos } from "@loomcast/db";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { ResearchContext } from "./context";
import { postedOrSeen, toPageRef, toResearchPages } from "./mappers";
import { loadNiche } from "./niche";
import { toResearchPosts } from "./posts";

const DAY_MS = 24 * 60 * 60_000;
/** Pages in "Study first". */
export const STUDY_FIRST_PAGES = 6;
/** Changes in "This week", newest first. */
export const THIS_WEEK_CHANGES = 20;
/** A follower count that moved by this share in a week is a change worth showing. */
export const FOLLOWERS_MOVE_SHARE = 0.05;
/** Posts in the last week this far from the page's usual cadence (and by 2 posts or more). */
export const CADENCE_MOVE_SHARE = 0.5;

/** "Study first" score: relevance × log10(1 + median views); pages without either score 0. */
export function studyScore(page: Pick<ResearchPage, "relevance" | "medianViews">): number {
  if (page.relevance === null || page.medianViews === null) return 0;
  return Math.round(page.relevance * Math.log10(1 + page.medianViews) * 1_000) / 1_000;
}

/**
 * `research.landscape` (spec 5b): the niche, one point per active or paused page, "Study first" (the
 * top pages by `studyScore` with their newest breakout) and "This week": breakouts posted in the
 * last 7 days, pages whose followers moved by 5% or more since a week ago, and pages that posted
 * half again more or less than their usual weekly cadence. Null for no workspace. A project's
 * relevance (phase 4) is not computed yet: `projectId` is accepted and ignored.
 */
export async function researchLandscape(
  ctx: ResearchContext,
  workspaceId: string,
): Promise<ResearchLandscape | null> {
  const { db } = ctx;
  if ((await ctx.workspace(db, workspaceId)) === null) return null;
  const now = ctx.clock.now();
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const [niche, rows] = await Promise.all([
    loadNiche(db, workspaceId),
    db
      .select()
      .from(researchAccounts)
      .where(
        and(
          eq(researchAccounts.workspaceId, workspaceId),
          inArray(researchAccounts.status, ["active", "paused"]),
        ),
      ),
  ]);
  const pages = await toResearchPages(db, rows, ctx.live, ctx.sign);
  const pageBy = new Map(pages.map((page) => [page.id, page]));
  const ids = pages.map((page) => page.id);

  const points = pages.map((page) => ({
    page: toPageRef(page),
    relevance: page.relevance,
    medianViews: page.medianViews,
    followers: page.followers,
    breakoutRate: page.breakoutRate,
    postsPerWeek: page.postsPerWeek,
    lastBreakoutAt: page.lastBreakoutAt,
  }));

  const ranked = pages
    .map((page) => ({ page, score: studyScore(page) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.page.handle.localeCompare(b.page.handle))
    .slice(0, STUDY_FIRST_PAGES);
  const lastBreakouts =
    ranked.length === 0
      ? []
      : await db
          .selectDistinctOn([researchVideos.accountId])
          .from(researchVideos)
          .where(
            and(
              inArray(
                researchVideos.accountId,
                ranked.map((entry) => entry.page.id),
              ),
              gte(researchVideos.outlierScore, RESEARCH_BREAKOUT_OUTLIER),
            ),
          )
          .orderBy(researchVideos.accountId, desc(postedOrSeen), desc(researchVideos.id));
  const breakoutPosts = await toResearchPosts(ctx, db, lastBreakouts);
  const breakoutBy = new Map(breakoutPosts.map((post) => [post.accountId, post]));
  const studyFirst = ranked.map((entry) => ({
    page: toPageRef(entry.page),
    score: entry.score,
    lastBreakout: breakoutBy.get(entry.page.id) ?? null,
  }));

  const thisWeek: ResearchWeekChange[] = [];
  if (ids.length > 0) {
    const fresh = await db
      .select()
      .from(researchVideos)
      .where(
        and(
          inArray(researchVideos.accountId, ids),
          gte(researchVideos.outlierScore, RESEARCH_BREAKOUT_OUTLIER),
          gte(postedOrSeen, weekAgo),
        ),
      )
      .orderBy(desc(postedOrSeen), desc(researchVideos.id))
      .limit(THIS_WEEK_CHANGES);
    for (const post of await toResearchPosts(ctx, db, fresh)) {
      const page = pageBy.get(post.accountId);
      if (page === undefined) continue;
      thisWeek.push({
        kind: "breakout",
        page: toPageRef(page),
        post,
        before: null,
        after: post.outlierScore,
        at: post.postedAt ?? post.firstSeenAt,
      });
    }

    // Followers now against the newest snapshot at least a week old.
    const before = await db
      .selectDistinctOn([researchAccountSnapshots.accountId], {
        accountId: researchAccountSnapshots.accountId,
        followers: researchAccountSnapshots.followers,
      })
      .from(researchAccountSnapshots)
      .where(
        and(
          inArray(researchAccountSnapshots.accountId, ids),
          lte(researchAccountSnapshots.capturedOn, weekAgo.toISOString().slice(0, 10)),
        ),
      )
      .orderBy(researchAccountSnapshots.accountId, desc(researchAccountSnapshots.capturedOn));
    for (const snapshot of before) {
      const page = pageBy.get(snapshot.accountId);
      if (page === undefined || page.followers === null || snapshot.followers === null) continue;
      if (snapshot.followers === 0) continue;
      const share = Math.abs(page.followers - snapshot.followers) / snapshot.followers;
      if (share < FOLLOWERS_MOVE_SHARE) continue;
      thisWeek.push({
        kind: "followers",
        page: toPageRef(page),
        post: null,
        before: snapshot.followers,
        after: page.followers,
        at: page.lastListedAt ?? now.toISOString(),
      });
    }

    // Posts in the last week against the page's usual posts a week.
    const recent = await db
      .select({
        accountId: researchVideos.accountId,
        posts: sql<number>`count(*)`.mapWith(Number),
      })
      .from(researchVideos)
      .where(
        and(
          inArray(researchVideos.accountId, ids),
          gte(researchVideos.postedAt, weekAgo),
          eq(researchVideos.postedAtApprox, false),
        ),
      )
      .groupBy(researchVideos.accountId);
    const recentBy = new Map(recent.map((row) => [row.accountId, row.posts]));
    for (const page of pages) {
      if (page.postsPerWeek === null || page.lastListedAt === null) continue;
      if (new Date(page.lastListedAt).getTime() < weekAgo.getTime()) continue;
      const posted = recentBy.get(page.id) ?? 0;
      const gap = Math.abs(posted - page.postsPerWeek);
      if (gap < 2 || gap < CADENCE_MOVE_SHARE * Math.max(page.postsPerWeek, 1)) continue;
      thisWeek.push({
        kind: "cadence",
        page: toPageRef(page),
        post: null,
        before: Math.round(page.postsPerWeek * 10) / 10,
        after: posted,
        at: page.lastListedAt,
      });
    }
  }
  thisWeek.sort((a, b) => b.at.localeCompare(a.at));
  return { niche, points, studyFirst, thisWeek: thisWeek.slice(0, THIS_WEEK_CHANGES) };
}
