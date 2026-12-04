import {
  ACTIVE_RESEARCH_SCAN_STATUSES,
  RESEARCH_BREAKOUT_OUTLIER,
  type ResearchPage,
  type ResearchPageRef,
  type ResearchRelevanceParts,
  type ResearchScanSummary,
  type ResearchTask,
  researchProfileUrl,
  type StudioRunWait,
} from "@loomcast/contracts";
import {
  devices,
  type JobRow,
  jobs,
  type ResearchAccountRow,
  type ResearchTaskRow,
  researchAccountSnapshots,
  researchScans,
  researchVideos,
} from "@loomcast/db";
import { and, count, desc, gte, inArray, max, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import type { RunLive } from "../studio/live";

const DAY_MS = 24 * 60 * 60_000;
/** Followers points of a page's sparkline. */
const TREND_POINTS = 12;

export const NO_RELEVANCE_PARTS: ResearchRelevanceParts = {
  topics: null,
  keywords: null,
  formats: null,
  judged: null,
  reason: null,
};

/** When a post counts as posted: its posting time, or when it was first seen. */
export const postedOrSeen = sql`coalesce(${researchVideos.postedAt}, ${researchVideos.firstSeenAt})`;

/** What a page shows beside its row: counts, its active scan, its trend and the Mac that listed it. */
export interface PageExtras {
  postCount: number;
  breakouts90d: number;
  lastBreakoutAt: Date | null;
  followersTrend: number[];
  activeScan: ResearchScanSummary | null;
  lastListedDevice: ResearchPage["lastListedDevice"];
}

const NO_EXTRAS: PageExtras = {
  postCount: 0,
  breakouts90d: 0,
  lastBreakoutAt: null,
  followersTrend: [],
  activeScan: null,
  lastListedDevice: null,
};

export function iso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

export function toResearchPage(
  row: ResearchAccountRow,
  extras: PageExtras = NO_EXTRAS,
): ResearchPage {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    platform: row.platform,
    handle: row.handle,
    profileUrl: row.profileUrl ?? researchProfileUrl(row.platform, row.handle),
    displayName: row.displayName,
    bio: row.bio,
    link: row.link,
    category: row.category,
    verified: row.verified,
    followers: row.followers,
    following: row.following,
    postsCount: row.postsCount,
    status: row.status,
    refreshCadence: row.refreshCadence,
    extractPolicy: row.extractPolicy,
    nextRefreshAt: iso(row.nextRefreshAt),
    lastListedAt: iso(row.lastListedAt),
    listSource: row.listSource,
    lastListedDevice: extras.lastListedDevice,
    listLimits: row.listLimits,
    listError: row.listError,
    postsPerWeek: row.postsPerWeek,
    medianViews: row.medianViews,
    medianLikes: row.medianLikes,
    engagementRate: row.engagementRate,
    breakoutRate: row.breakoutRate,
    breakouts90d: extras.breakouts90d,
    lastBreakoutAt: iso(extras.lastBreakoutAt),
    followersTrend: extras.followersTrend,
    relevance: row.relevance,
    relevanceParts: row.relevanceParts ?? NO_RELEVANCE_PARTS,
    relevancePinned: row.relevancePinned,
    postCount: extras.postCount,
    activeScan: extras.activeScan,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toPageRef(page: ResearchPage): ResearchPageRef {
  return {
    id: page.id,
    platform: page.platform,
    handle: page.handle,
    displayName: page.displayName,
    profileUrl: page.profileUrl,
    followers: page.followers,
    medianViews: page.medianViews,
    status: page.status,
    listLimits: page.listLimits,
  };
}

/** Pages with their extras, in the order given. */
export async function toResearchPages(
  executor: Executor,
  rows: readonly ResearchAccountRow[],
  live: RunLive,
): Promise<ResearchPage[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const since90 = new Date(live.clock.now().getTime() - 90 * DAY_MS);
  const deviceIds = [
    ...new Set(
      rows.flatMap((row) => (row.lastListedDeviceId === null ? [] : [row.lastListedDeviceId])),
    ),
  ];
  const [posts, breakouts, scans, trends, deviceRows] = await Promise.all([
    executor
      .select({ accountId: researchVideos.accountId, total: count() })
      .from(researchVideos)
      .where(inArray(researchVideos.accountId, ids))
      .groupBy(researchVideos.accountId),
    executor
      .select({
        accountId: researchVideos.accountId,
        recent: sql<number>`count(*) filter (where ${postedOrSeen} >= ${since90})`.mapWith(Number),
        last: max(postedOrSeen).mapWith((value: string | Date | null) =>
          value === null ? null : new Date(value),
        ),
      })
      .from(researchVideos)
      .where(
        and(
          inArray(researchVideos.accountId, ids),
          gte(researchVideos.outlierScore, RESEARCH_BREAKOUT_OUTLIER),
        ),
      )
      .groupBy(researchVideos.accountId),
    executor
      .select()
      .from(researchScans)
      .where(
        and(
          inArray(researchScans.accountId, ids),
          inArray(researchScans.status, [...ACTIVE_RESEARCH_SCAN_STATUSES]),
        ),
      ),
    executor
      .select({
        accountId: researchAccountSnapshots.accountId,
        followers: researchAccountSnapshots.followers,
        capturedOn: researchAccountSnapshots.capturedOn,
      })
      .from(researchAccountSnapshots)
      .where(inArray(researchAccountSnapshots.accountId, ids))
      .orderBy(desc(researchAccountSnapshots.capturedOn)),
    deviceIds.length === 0
      ? Promise.resolve([])
      : executor
          .select({ id: devices.id, name: devices.name })
          .from(devices)
          .where(inArray(devices.id, deviceIds)),
  ]);
  const postsBy = new Map(posts.map((row) => [row.accountId, row.total]));
  const breakoutsBy = new Map(breakouts.map((row) => [row.accountId, row]));
  const scanBy = new Map(scans.map((row) => [row.accountId, row]));
  const trendBy = new Map<string, number[]>();
  for (const row of trends) {
    const list = trendBy.get(row.accountId) ?? [];
    if (list.length < TREND_POINTS && row.followers !== null) list.push(row.followers);
    trendBy.set(row.accountId, list);
  }
  const deviceBy = new Map(deviceRows.map((row) => [row.id, row.name]));
  const online = live.presence.connectedDevices();
  return rows.map((row) => {
    const scan = scanBy.get(row.id);
    const deviceName =
      row.lastListedDeviceId === null ? undefined : deviceBy.get(row.lastListedDeviceId);
    return toResearchPage(row, {
      postCount: postsBy.get(row.id) ?? 0,
      breakouts90d: breakoutsBy.get(row.id)?.recent ?? 0,
      lastBreakoutAt: breakoutsBy.get(row.id)?.last ?? null,
      followersTrend: (trendBy.get(row.id) ?? []).reverse(),
      activeScan:
        scan === undefined
          ? null
          : {
              id: scan.id,
              kind: scan.kind === "refresh" ? "refresh" : "scan",
              status: scan.status,
              counts: scan.counts,
              createdAt: scan.createdAt.toISOString(),
            },
      lastListedDevice:
        row.lastListedDeviceId === null || deviceName === undefined
          ? null
          : {
              id: row.lastListedDeviceId,
              name: deviceName,
              online: online.has(row.lastListedDeviceId),
            },
    });
  });
}

/**
 * Why a queued task waits: a later start (`backoff`: a retry, pacing or tomorrow's budget), else
 * what the devices module says about its job. Null for any other status, and while a server-side
 * listing (no job) runs.
 */
export function taskWait(
  row: ResearchTaskRow,
  job: JobRow | undefined,
  live: RunLive,
): StudioRunWait | null {
  if (row.status !== "queued" || job === undefined) return null;
  if (job.notBefore !== null && job.notBefore.getTime() > live.clock.now().getTime()) {
    return { reason: "backoff", retryAt: job.notBefore.toISOString() };
  }
  return live.capacity.waitFor(job);
}

export function toResearchTask(
  row: ResearchTaskRow,
  live: { device: ResearchTask["device"]; wait: StudioRunWait | null } = {
    device: null,
    wait: null,
  },
): ResearchTask {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    scanId: row.scanId,
    kind: row.kind === "list" ? "list" : "extract",
    pageId: row.accountId,
    postId: row.videoId,
    label: row.label,
    status: row.status,
    progress: row.progress,
    error: row.error,
    attempt: row.attempt,
    device: live.device,
    wait: live.wait,
    warnings: row.warnings,
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
  };
}

/** Tasks with their devices and wait reasons, in the order given. */
export async function toResearchTasks(
  executor: Executor,
  rows: readonly ResearchTaskRow[],
  live: RunLive,
): Promise<ResearchTask[]> {
  if (rows.length === 0) return [];
  const deviceIds = [
    ...new Set(rows.flatMap((row) => (row.deviceId === null ? [] : [row.deviceId]))),
  ];
  const jobIds = rows.flatMap((row) =>
    row.status === "queued" && row.jobId !== null ? [row.jobId] : [],
  );
  const [deviceRows, jobRows] = await Promise.all([
    deviceIds.length === 0
      ? Promise.resolve([])
      : executor
          .select({ id: devices.id, name: devices.name })
          .from(devices)
          .where(inArray(devices.id, deviceIds)),
    jobIds.length === 0
      ? Promise.resolve([])
      : executor.select().from(jobs).where(inArray(jobs.id, jobIds)),
  ]);
  const deviceBy = new Map(deviceRows.map((row) => [row.id, row.name]));
  const jobBy = new Map(jobRows.map((job) => [job.id, job]));
  const online = live.presence.connectedDevices();
  return rows.map((row) => {
    const name = row.deviceId === null ? undefined : deviceBy.get(row.deviceId);
    return toResearchTask(row, {
      device:
        row.deviceId === null || name === undefined
          ? null
          : { id: row.deviceId, name, online: online.has(row.deviceId) },
      wait: taskWait(row, row.jobId === null ? undefined : jobBy.get(row.jobId), live),
    });
  });
}
