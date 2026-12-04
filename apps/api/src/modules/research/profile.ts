import {
  RESEARCH_LENGTH_BUCKETS,
  RESEARCH_LENGTH_RANGES,
  type ResearchLengthBucket,
  type ResearchPage,
  type ResearchPageDetail,
  type ResearchShareRow,
} from "@loomcast/contracts";
import { researchAccountSnapshots, researchScans, researchVideos } from "@loomcast/db";
import { and, asc, desc, eq, gte, isNotNull, lte } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { postedOrSeen } from "./mappers";
import { preciseMedian } from "./math";

const DAY_MS = 24 * 60 * 60_000;
/** The window of "Formats and length". */
const PROFILE_WINDOW_DAYS = 90;

/** The length bucket of a post of `durationS` seconds. */
export function lengthBucket(durationS: number): ResearchLengthBucket {
  for (const bucket of RESEARCH_LENGTH_BUCKETS) {
    const [from, to] = RESEARCH_LENGTH_RANGES[bucket];
    if (durationS >= from && (to === null || durationS < to)) return bucket;
  }
  return "over_180s";
}

interface PostFacts {
  kind: string | null;
  durationS: number | null;
  outlierScore: number | null;
}

/** Share of the posts and their median outlier per key, most posts first. */
export function shareRows(
  posts: readonly PostFacts[],
  keyOf: (post: PostFacts) => string | null,
  order?: readonly string[],
): ResearchShareRow[] {
  const groups = new Map<string, PostFacts[]>();
  for (const post of posts) {
    const key = keyOf(post);
    if (key === null) continue;
    groups.set(key, [...(groups.get(key) ?? []), post]);
  }
  const total = [...groups.values()].reduce((sum, group) => sum + group.length, 0);
  const rows = [...groups.entries()].map(([key, group]) => ({
    key,
    posts: group.length,
    share: total === 0 ? 0 : Math.round((group.length / total) * 1_000) / 1_000,
    medianOutlier: preciseMedian(
      group.flatMap((post) => (post.outlierScore === null ? [] : [post.outlierScore])),
    ),
  }));
  return order === undefined
    ? rows.sort((a, b) => b.posts - a.posts || a.key.localeCompare(b.key))
    : rows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
}

/**
 * The 30-day change of followers: now against the newest account snapshot at least 30 days old,
 * or the oldest one when history is shorter. Null without followers or snapshots.
 */
async function followersChange(
  executor: Executor,
  page: ResearchPage,
  now: Date,
): Promise<number | null> {
  if (page.followers === null) return null;
  const cutoff = new Date(now.getTime() - 30 * DAY_MS).toISOString().slice(0, 10);
  const [older] = await executor
    .select({ followers: researchAccountSnapshots.followers })
    .from(researchAccountSnapshots)
    .where(
      and(
        eq(researchAccountSnapshots.accountId, page.id),
        lte(researchAccountSnapshots.capturedOn, cutoff),
        isNotNull(researchAccountSnapshots.followers),
      ),
    )
    .orderBy(desc(researchAccountSnapshots.capturedOn))
    .limit(1);
  const [oldest] =
    older === undefined
      ? await executor
          .select({ followers: researchAccountSnapshots.followers })
          .from(researchAccountSnapshots)
          .where(
            and(
              eq(researchAccountSnapshots.accountId, page.id),
              isNotNull(researchAccountSnapshots.followers),
            ),
          )
          .orderBy(asc(researchAccountSnapshots.capturedOn))
          .limit(1)
      : [older];
  if (oldest?.followers === null || oldest?.followers === undefined) return null;
  return page.followers - oldest.followers;
}

/** What a page's profile shows beside the page: follower change, formats, lengths, report. */
export async function pageDetail(
  executor: Executor,
  page: ResearchPage,
  now: Date,
): Promise<ResearchPageDetail> {
  const since = new Date(now.getTime() - PROFILE_WINDOW_DAYS * DAY_MS);
  const [posts, reports, change] = await Promise.all([
    executor
      .select({
        kind: researchVideos.kind,
        durationS: researchVideos.durationS,
        outlierScore: researchVideos.outlierScore,
      })
      .from(researchVideos)
      .where(and(eq(researchVideos.accountId, page.id), gte(postedOrSeen, since))),
    executor
      .select({ entryId: researchScans.reportEntryId })
      .from(researchScans)
      .where(and(eq(researchScans.accountId, page.id), isNotNull(researchScans.reportEntryId)))
      .orderBy(desc(researchScans.createdAt))
      .limit(1),
    followersChange(executor, page, now),
  ]);
  return {
    page,
    followersChange30d: change,
    formats: shareRows(posts, (post) => post.kind),
    lengths: shareRows(
      posts,
      (post) => (post.durationS === null ? null : lengthBucket(post.durationS)),
      RESEARCH_LENGTH_BUCKETS,
    ),
    latestReportEntryId: reports[0]?.entryId ?? null,
  };
}
