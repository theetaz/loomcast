import {
  RESEARCH_BREAKOUT_OUTLIER,
  RESEARCH_BREAKOUT_RATE_POSTS,
  type ResearchPageSchedule,
  type ResearchScheduleCell,
} from "@loomcast/contracts";
import { researchAccounts, researchVideos } from "@loomcast/db";
import { and, desc, eq, gte } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { preciseMedian } from "./math";
import { localTime } from "./time";

const DAY_MS = 24 * 60 * 60_000;
const WEEK_MS = 7 * DAY_MS;
/** Posts a week are counted over this window. */
const CADENCE_WINDOW_DAYS = 90;
/** The posting schedule looks back this far. */
const SCHEDULE_WINDOW_DAYS = 365;

/** A post's facts for the cadence and rates. */
export interface CadencePost {
  postedAt: Date | null;
  /** The source's estimate (YouTube's flat listing): counted for cadence, not for hours. */
  postedAtApprox: boolean;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  outlierScore: number | null;
}

export interface PageRates {
  postsPerWeek: number | null;
  typicalGapHours: number | null;
  breakoutRate: number | null;
  engagementRate: number | null;
}

const round = (value: number, places: number) => {
  const f = 10 ** places;
  return Math.round(value * f) / f;
};

/**
 * Cadence and rates of a page from its posts (any order):
 * - posts a week: posts dated in the last 90 days over the span they cover (from the oldest of
 *   them to now, at least a week), so a listing of only the newest posts still measures cadence;
 * - typical gap: the median hours between consecutive dated posts among the newest 30;
 * - breakout rate: the share of the newest 30 posts with an outlier score at 3 or more;
 * - engagement: the median of (likes + comments + shares) / views over the newest 30 posts with
 *   views, or / followers when the source gives no views (X).
 * Each is null when there is nothing to measure.
 */
export function pageRates(
  posts: readonly CadencePost[],
  followers: number | null,
  now: Date,
): PageRates {
  const dated = posts
    .filter((post): post is CadencePost & { postedAt: Date } => post.postedAt !== null)
    .sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime());
  const windowStart = now.getTime() - CADENCE_WINDOW_DAYS * DAY_MS;
  const recent = dated.filter((post) => post.postedAt.getTime() >= windowStart);
  const oldest = recent.at(-1);
  const postsPerWeek =
    oldest === undefined
      ? null
      : round(
          recent.length / (Math.max(WEEK_MS, now.getTime() - oldest.postedAt.getTime()) / WEEK_MS),
          2,
        );

  const newest = dated.slice(0, RESEARCH_BREAKOUT_RATE_POSTS);
  const gaps: number[] = [];
  for (let i = 1; i < newest.length; i += 1) {
    const later = newest[i - 1] as CadencePost & { postedAt: Date };
    const earlier = newest[i] as CadencePost & { postedAt: Date };
    gaps.push((later.postedAt.getTime() - earlier.postedAt.getTime()) / (60 * 60_000));
  }
  const typicalGap = preciseMedian(gaps);

  const lastPosts = [...posts]
    .sort((a, b) => (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0))
    .slice(0, RESEARCH_BREAKOUT_RATE_POSTS);
  const scored = lastPosts.filter((post) => post.outlierScore !== null);
  const breakoutRate =
    scored.length === 0
      ? null
      : round(
          scored.filter((post) => (post.outlierScore ?? 0) >= RESEARCH_BREAKOUT_OUTLIER).length /
            scored.length,
          3,
        );

  const interactions = (post: CadencePost) =>
    (post.likes ?? 0) + (post.comments ?? 0) + (post.shares ?? 0);
  const withViews = lastPosts.filter((post) => (post.views ?? 0) > 0);
  const engagement =
    withViews.length > 0
      ? withViews.map((post) => interactions(post) / (post.views as number))
      : followers !== null && followers > 0
        ? lastPosts
            .filter((post) => post.likes !== null)
            .map((post) => interactions(post) / followers)
        : [];
  const engagementRate = engagement.length === 0 ? null : round(preciseMedianRaw(engagement), 4);

  return {
    postsPerWeek,
    typicalGapHours: typicalGap === null ? null : round(typicalGap, 1),
    breakoutRate,
    engagementRate,
  };
}

function preciseMedianRaw(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

async function cadencePosts(executor: Executor, accountId: string, since: Date) {
  return executor
    .select({
      postedAt: researchVideos.postedAt,
      postedAtApprox: researchVideos.postedAtApprox,
      views: researchVideos.views,
      likes: researchVideos.likes,
      comments: researchVideos.comments,
      shares: researchVideos.shares,
      outlierScore: researchVideos.outlierScore,
    })
    .from(researchVideos)
    .where(and(eq(researchVideos.accountId, accountId), gte(researchVideos.postedAt, since)))
    .orderBy(desc(researchVideos.postedAt));
}

/** Recomputes and stores a page's posts a week, breakout rate and engagement rate. */
export async function recomputePageRates(
  executor: Executor,
  accountId: string,
  now: Date,
): Promise<PageRates> {
  const [account] = await executor
    .select({ followers: researchAccounts.followers })
    .from(researchAccounts)
    .where(eq(researchAccounts.id, accountId));
  const posts = await cadencePosts(
    executor,
    accountId,
    new Date(now.getTime() - SCHEDULE_WINDOW_DAYS * DAY_MS),
  );
  const rates = pageRates(posts, account?.followers ?? null, now);
  await executor
    .update(researchAccounts)
    .set({
      postsPerWeek: rates.postsPerWeek,
      breakoutRate: rates.breakoutRate,
      engagementRate: rates.engagementRate,
    })
    .where(eq(researchAccounts.id, accountId));
  return rates;
}

/**
 * The weekday-by-hour cells of a page's posts of the last year, in `timeZone` (Monday first):
 * posts per cell and their median outlier. Only exact posting times count; `hasTimes` is false
 * when there are none (Instagram listed logged out, YouTube's approximate dates).
 */
export function scheduleCells(
  posts: readonly CadencePost[],
  timeZone: string,
): { cells: ResearchScheduleCell[][]; hasTimes: boolean } {
  const groups: number[][][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => []),
  );
  const counts: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  let hasTimes = false;
  for (const post of posts) {
    if (post.postedAt === null || post.postedAtApprox) continue;
    hasTimes = true;
    const { weekday, hour } = localTime(post.postedAt, timeZone);
    (counts[weekday] as number[])[hour] = ((counts[weekday] as number[])[hour] ?? 0) + 1;
    if (post.outlierScore !== null)
      ((groups[weekday] as number[][])[hour] as number[]).push(post.outlierScore);
  }
  const cells = counts.map((row, weekday) =>
    row.map((posts, hour) => ({
      posts,
      medianOutlier: preciseMedian((groups[weekday] as number[][])[hour] as number[]),
    })),
  );
  return { cells, hasTimes };
}

/** `research.pages.schedule` of one page. */
export async function pageSchedule(
  executor: Executor,
  page: { id: string; followers: number | null },
  timeZone: string,
  now: Date,
): Promise<ResearchPageSchedule> {
  const posts = await cadencePosts(
    executor,
    page.id,
    new Date(now.getTime() - SCHEDULE_WINDOW_DAYS * DAY_MS),
  );
  const { cells, hasTimes } = scheduleCells(posts, timeZone);
  const rates = pageRates(posts, page.followers, now);
  return {
    pageId: page.id,
    timeZone,
    hasTimes,
    cells,
    postsPerWeek: rates.postsPerWeek,
    typicalGapHours: rates.typicalGapHours,
    breakoutRate: rates.breakoutRate,
  };
}
