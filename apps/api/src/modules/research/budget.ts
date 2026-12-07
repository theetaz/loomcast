import {
  RESEARCH_BUDGETS,
  RESEARCH_METRICS_DEFAULTS,
  RESEARCH_PACING,
  type ResearchLimits,
  type ResearchMetricsSettings,
  type ResearchPlatform,
} from "@loomcast/contracts";
import { jobs, researchAccounts, researchSettings, researchTasks } from "@loomcast/db";
import { and, eq, gte, inArray, lt, max, ne, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { nextLocalMidnight } from "./time";

const DAY_MS = 24 * 60 * 60_000;
/** How far ahead a task over the daily cap may be placed. */
const MAX_DAYS_AHEAD = 30;

/** Which daily cap a task counts against. */
export type BudgetKind = "list" | "extract";

/** The workspace's limits: its own daily caps, else `RESEARCH_BUDGETS`. */
export async function researchLimits(
  executor: Executor,
  workspaceId: string,
): Promise<ResearchLimits> {
  const [row] = await executor
    .select()
    .from(researchSettings)
    .where(eq(researchSettings.workspaceId, workspaceId));
  return {
    listingsPerDay: row?.listingsPerDay ?? RESEARCH_BUDGETS.listingsPerDay,
    extractionsPerDay: row?.extractionsPerDay ?? RESEARCH_BUDGETS.extractionsPerDay,
    framesBytes: row?.framesBudgetBytes ?? RESEARCH_BUDGETS.framesBytes,
    pagesPerWorkspace: RESEARCH_BUDGETS.pagesPerWorkspace,
  };
}

/** The numbers refresh of a workspace (`research.metrics`): how often, and over which posts. */
export async function metricsSettings(
  executor: Executor,
  workspaceId: string,
): Promise<ResearchMetricsSettings> {
  const [row] = await executor
    .select({
      refreshMinutes: researchSettings.metricsRefreshMinutes,
      windowDays: researchSettings.metricsWindowDays,
    })
    .from(researchSettings)
    .where(eq(researchSettings.workspaceId, workspaceId));
  return {
    refreshMinutes: row?.refreshMinutes ?? RESEARCH_METRICS_DEFAULTS.refreshMinutes,
    windowDays: row?.windowDays ?? RESEARCH_METRICS_DEFAULTS.windowDays,
  };
}

/** The local day of `now` in `timeZone`: its start and the next midnight. */
export function localDay(now: Date, timeZone: string): { start: Date; end: Date } {
  const end = nextLocalMidnight(now, timeZone);
  return { start: nextLocalMidnight(new Date(end.getTime() - DAY_MS - 1), timeZone), end };
}

/** When a task is due: its job's `not_before`, else when it was created. */
const dueAt = sql<Date>`coalesce(${jobs.notBefore}, ${researchTasks.createdAt})`;

/**
 * Tasks of `kind` due in `[start, end)` (cancelled ones do not count): what a day's cap has
 * used. A task held for a later day counts on that day.
 */
export async function tasksDue(
  executor: Executor,
  workspaceId: string,
  kind: BudgetKind,
  start: Date,
  end: Date,
  excludeTaskId?: string,
): Promise<number> {
  const [row] = await executor
    .select({ total: sql<number>`count(*)`.mapWith(Number) })
    .from(researchTasks)
    .leftJoin(jobs, eq(jobs.id, researchTasks.jobId))
    .where(
      and(
        eq(researchTasks.workspaceId, workspaceId),
        eq(researchTasks.kind, kind),
        ne(researchTasks.status, "cancelled"),
        excludeTaskId === undefined ? undefined : ne(researchTasks.id, excludeTaskId),
        gte(dueAt, start),
        lt(dueAt, end),
      ),
    );
  return row?.total ?? 0;
}

/**
 * The latest start already planned for research jobs of `platform` in the workspace that have
 * not started: new work of that platform goes 60 to 120 s after it.
 */
async function lastPlanned(
  executor: Executor,
  workspaceId: string,
  platform: ResearchPlatform,
  now: Date,
): Promise<Date | null> {
  // A job without `not_before` may start now.
  const [row] = await executor
    .select({ last: max(sql<Date>`coalesce(${jobs.notBefore}, ${now})`) })
    .from(researchTasks)
    .innerJoin(jobs, eq(jobs.id, researchTasks.jobId))
    .innerJoin(researchAccounts, eq(researchAccounts.id, researchTasks.accountId))
    .where(
      and(
        eq(researchTasks.workspaceId, workspaceId),
        eq(researchAccounts.platform, platform),
        inArray(jobs.status, ["queued", "dispatched"]),
      ),
    );
  const last = row?.last;
  return last === null || last === undefined ? null : new Date(last);
}

export interface Placement {
  /** Null to start as soon as an agent is free. */
  notBefore: Date | null;
  /** True when the task waits for a later day because today's cap is used up. */
  deferred: boolean;
}

/**
 * When a new task may start: the first local day with room under its cap (today, else the
 * following days from their midnight), then 60 to 120 s after the last job of the same platform
 * already planned in the workspace (`RESEARCH_PACING`, jittered by `random`).
 */
export async function placeTask(
  executor: Executor,
  input: {
    workspaceId: string;
    timeZone: string;
    kind: BudgetKind;
    platform: ResearchPlatform;
    cap: number;
    now: Date;
    random: () => number;
    /** The task being placed, which must not count against its own cap. */
    taskId?: string;
  },
): Promise<Placement> {
  let day = localDay(input.now, input.timeZone);
  let earliest = input.now;
  let deferred = false;
  for (let i = 0; i < MAX_DAYS_AHEAD; i += 1) {
    const due = await tasksDue(
      executor,
      input.workspaceId,
      input.kind,
      day.start,
      day.end,
      input.taskId,
    );
    if (due < input.cap) {
      break;
    }
    deferred = true;
    earliest = day.end;
    day = localDay(new Date(day.end.getTime() + 1), input.timeZone);
  }
  const last = await lastPlanned(executor, input.workspaceId, input.platform, input.now);
  const gap =
    RESEARCH_PACING.minGapMs +
    Math.round((RESEARCH_PACING.maxGapMs - RESEARCH_PACING.minGapMs) * input.random());
  const paced =
    last === null ? earliest : new Date(Math.max(earliest.getTime(), last.getTime() + gap));
  return {
    notBefore: paced.getTime() <= input.now.getTime() ? null : paced,
    deferred,
  };
}
