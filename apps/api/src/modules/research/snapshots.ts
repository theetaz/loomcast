import type {
  ResearchAccountSnapshot,
  ResearchListSource,
  ResearchPageHistory,
} from "@loomcast/contracts";
import { type ResearchAccountRow, researchAccountSnapshots, researchVideos } from "@loomcast/db";
import { and, asc, eq, gte } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { addDays, weekStart } from "./time";

/** The UTC day of `date`, as account snapshots are keyed. */
export function snapshotDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Records the account's numbers for the day: one row per page and day, the last listing of the
 * day winning, so history holds one point a day however often a page is listed.
 */
export async function snapshotAccount(
  executor: Executor,
  account: Pick<
    ResearchAccountRow,
    "id" | "followers" | "following" | "postsCount" | "medianViews"
  >,
  source: ResearchListSource,
  now: Date,
): Promise<void> {
  const values = {
    followers: account.followers,
    following: account.following,
    postsCount: account.postsCount,
    medianViews: account.medianViews,
    source,
  };
  await executor
    .insert(researchAccountSnapshots)
    .values({ accountId: account.id, capturedOn: snapshotDay(now), ...values })
    .onConflictDoUpdate({
      target: [researchAccountSnapshots.accountId, researchAccountSnapshots.capturedOn],
      set: values,
    });
}

/** A page's account snapshots, oldest first. */
export async function accountSnapshots(
  executor: Executor,
  accountId: string,
): Promise<ResearchAccountSnapshot[]> {
  const rows = await executor
    .select()
    .from(researchAccountSnapshots)
    .where(eq(researchAccountSnapshots.accountId, accountId))
    .orderBy(asc(researchAccountSnapshots.capturedOn));
  return rows.map((row) => ({
    capturedOn: row.capturedOn,
    followers: row.followers,
    following: row.following,
    postsCount: row.postsCount,
    medianViews: row.medianViews,
    source: row.source,
  }));
}

/**
 * A page's history: its account snapshots, oldest first, and its posts per local week (Mondays,
 * in `timeZone`) from the week of the first snapshot to this week.
 */
export async function pageHistory(
  executor: Executor,
  accountId: string,
  timeZone: string,
  now: Date,
): Promise<ResearchPageHistory> {
  const snapshots = await accountSnapshots(executor, accountId);
  const startsOn = snapshots[0]?.capturedOn ?? null;
  if (startsOn === null) return { pageId: accountId, startsOn, snapshots, weeks: [] };
  const first = weekStart(new Date(`${startsOn}T12:00:00.000Z`), timeZone);
  const last = weekStart(now, timeZone);
  const posted = await executor
    .select({ postedAt: researchVideos.postedAt })
    .from(researchVideos)
    .where(
      and(
        eq(researchVideos.accountId, accountId),
        gte(researchVideos.postedAt, new Date(`${addDays(first, -1)}T00:00:00.000Z`)),
      ),
    );
  const counts = new Map<string, number>();
  for (const { postedAt } of posted) {
    if (postedAt === null) continue;
    const week = weekStart(postedAt, timeZone);
    if (week < first) continue;
    counts.set(week, (counts.get(week) ?? 0) + 1);
  }
  const weeks: ResearchPageHistory["weeks"] = [];
  for (let week = first; week <= last; week = addDays(week, 7)) {
    weeks.push({ weekStart: week, posts: counts.get(week) ?? 0 });
  }
  return { pageId: accountId, startsOn, snapshots, weeks };
}
