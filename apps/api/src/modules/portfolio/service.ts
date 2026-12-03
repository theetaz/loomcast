import {
  type Platform,
  PORTFOLIO_DAILY_MAX_DAYS,
  PORTFOLIO_HEALTH,
  PORTFOLIO_HEALTH_STATES,
  type Portfolio,
  type PortfolioHealthState,
  type PortfolioQuery,
  type PortfolioWorkspace,
  type ProgressStep,
  type ProgressStepKey,
  progressStage,
  type Workspace,
} from "@loomcast/contracts";
import type { Database } from "@loomcast/db";
import { sql } from "drizzle-orm";
import { type WorkspaceFacts, workspaceHealth } from "./health";

// Every workspace side by side. A handful of grouped queries over posts, captures, items,
// channels and production progress; health and tasks come from `workspaceHealth`.

const DAY = 24 * 60 * 60_000;

/** Live posts: published for real, not dry-run. */
const LIVE = sql`sp.status = 'published' and not sp.dry_run`;

const toDate = (value: Date | string | null): Date | null =>
  value === null ? null : value instanceof Date ? value : new Date(value);

const toIso = (value: Date | string | null) => toDate(value)?.toISOString() ?? null;

/** `YYYY-MM-DD` of `date` in `timeZone`. */
export function localDay(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Whole calendar days from `now` to `until`, both read in `timeZone`. */
export function calendarDaysBetween(now: Date, until: Date, timeZone: string): number {
  const days = (Date.parse(localDay(until, timeZone)) - Date.parse(localDay(now, timeZone))) / DAY;
  return Math.max(0, Math.round(days));
}

const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/**
 * The buckets of `[from, to)`: UTC days up to `PORTFOLIO_DAILY_MAX_DAYS`, else weeks starting on
 * Monday. `bucketOf` gives the index of a time inside the range.
 */
export function bucketsOf(from: Date, to: Date) {
  const span = to.getTime() - from.getTime();
  const granularity: "day" | "week" = span <= PORTFOLIO_DAILY_MAX_DAYS * DAY ? "day" : "week";
  const firstDay = Date.parse(utcDay(from.getTime()));
  const weekday = (new Date(firstDay).getUTCDay() + 6) % 7; // Monday 0
  const start = granularity === "day" ? firstDay : firstDay - weekday * DAY;
  const step = granularity === "day" ? DAY : 7 * DAY;
  const buckets: string[] = [];
  for (let time = start; time < to.getTime(); time += step) buckets.push(utcDay(time));
  const bucketOf = (time: number) => Math.floor((time - start) / step);
  return { granularity, buckets, bucketOf };
}

interface PublishedRow {
  workspace_id: string;
  all_time: number;
  items: number;
  last_at: Date | string | null;
  posting_window: number;
  last7d: number;
}

interface LeadRow {
  workspace_id: string;
  posts: number;
  median_hours: number | null;
}

interface RangePostRow {
  workspace_id: string;
  published_at: Date | string;
  views: number | string | null;
}

interface OpenRow {
  workspace_id: string;
  posts: number;
  items: number;
  next_at: Date | string | null;
  until: Date | string | null;
}

interface StateRow {
  workspace_id: string;
  state: string;
  count: number;
}

interface FailedRow {
  workspace_id: string;
  title: string;
  platform: Platform;
  error: string | null;
  scheduled_at: Date | string;
}

interface TitledRow {
  workspace_id: string;
  title: string;
  at: Date | string | null;
}

interface ChannelRow {
  id: string;
  workspace_id: string;
  display_name: string;
  platform: Platform;
  status: string;
  blocking: boolean;
}

interface ProgressRow {
  workspace_id: string;
  title: string;
  steps: ProgressStep[];
}

const IN_PRODUCTION = new Set(["script", "storyboard", "voice", "render"]);

function group<T extends { workspace_id: string }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.workspace_id);
    if (list) list.push(row);
    else map.set(row.workspace_id, [row]);
  }
  return map;
}

export interface PortfolioService {
  get(query: PortfolioQuery, workspaces: readonly Workspace[], now?: Date): Promise<Portfolio>;
}

export function createPortfolioService(db: Database): PortfolioService {
  async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
    const result = await db.execute<T & Record<string, unknown>>(query);
    return result.rows as T[];
  }

  return {
    async get(query, workspaces, now = new Date()) {
      const from = new Date(query.from);
      const to = new Date(query.to);
      const previousFrom = new Date(from.getTime() - (to.getTime() - from.getTime()));
      const postingFrom = new Date(now.getTime() - PORTFOLIO_HEALTH.postingDays * DAY);
      const failedFrom = new Date(now.getTime() - PORTFOLIO_HEALTH.failedDays * DAY);
      const leadFrom = new Date(now.getTime() - PORTFOLIO_HEALTH.justInTimeDays * DAY);
      const weekAgo = new Date(now.getTime() - 7 * DAY);

      const [
        published,
        lead,
        rangePosts,
        open,
        states,
        failed,
        missed,
        review,
        channels,
        progress,
      ] = await Promise.all([
        rows<PublishedRow>(sql`
            select ci.workspace_id,
              count(*)::int as all_time,
              count(distinct sp.item_id)::int as items,
              max(sp.published_at) as last_at,
              count(*) filter (where sp.published_at >= ${postingFrom.toISOString()}::timestamptz)::int as posting_window,
              count(*) filter (where sp.published_at >= ${weekAgo.toISOString()}::timestamptz)::int as last7d
            from scheduled_posts sp
            join content_items ci on ci.id = sp.item_id
            where ${LIVE}
            group by ci.workspace_id`),
        rows<LeadRow>(sql`
            select ci.workspace_id,
              count(*)::int as posts,
              (percentile_cont(0.5) within group (
                order by extract(epoch from sp.scheduled_at - sp.created_at) / 3600
              ))::float8 as median_hours
            from scheduled_posts sp
            join content_items ci on ci.id = sp.item_id
            where ${LIVE} and sp.published_at >= ${leadFrom.toISOString()}::timestamptz
            group by ci.workspace_id`),
        rows<RangePostRow>(sql`
            select ci.workspace_id, sp.published_at, latest.views
            from scheduled_posts sp
            join content_items ci on ci.id = sp.item_id
            left join lateral (
              select pm.views from post_metrics pm
              where pm.post_id = sp.id
              order by pm.captured_at desc, pm.id desc
              limit 1
            ) latest on true
            where ${LIVE}
              and sp.published_at >= ${previousFrom.toISOString()}::timestamptz
              and sp.published_at < ${to.toISOString()}::timestamptz`),
        rows<OpenRow>(sql`
            select ci.workspace_id,
              count(*)::int as posts,
              count(distinct sp.item_id)::int as items,
              min(sp.scheduled_at) as next_at,
              max(sp.scheduled_at) as until
            from scheduled_posts sp
            join content_items ci on ci.id = sp.item_id
            where sp.status in ('planned', 'queued') and sp.scheduled_at > ${now.toISOString()}::timestamptz
            group by ci.workspace_id`),
        rows<StateRow>(sql`
            select workspace_id, state::text as state, count(*)::int as count
            from content_items
            where archived_at is null
            group by workspace_id, state`),
        rows<FailedRow>(sql`
            select ci.workspace_id, ci.title, c.platform, sp.last_error ->> 'message' as error,
              sp.scheduled_at
            from scheduled_posts sp
            join content_items ci on ci.id = sp.item_id
            join channels c on c.id = sp.channel_id
            where sp.status = 'failed' and sp.scheduled_at >= ${failedFrom.toISOString()}::timestamptz
            order by sp.scheduled_at desc`),
        rows<TitledRow>(sql`
            select ci.workspace_id, ci.title, sp.scheduled_at as at
            from scheduled_posts sp
            join content_items ci on ci.id = sp.item_id
            where sp.status = 'missed'
            order by sp.scheduled_at desc`),
        rows<TitledRow>(sql`
            select workspace_id, title, target_at as at
            from content_items
            where state = 'review' and archived_at is null
            order by target_at asc nulls last, updated_at asc`),
        rows<ChannelRow>(sql`
            select c.id, c.workspace_id, c.display_name, c.platform, c.status::text as status,
              exists (
                select 1 from scheduled_posts sp
                where sp.channel_id = c.id and sp.status in ('planned', 'queued')
              ) as blocking
            from channels c
            where c.status <> 'disabled'
            order by c.display_name`),
        rows<ProgressRow>(sql`
            select cp.workspace_id, ci.title, cp.steps
            from content_progress cp
            join content_items ci on ci.id = cp.item_id
            where ci.archived_at is null and ci.state <> 'archived'
              and cp.steps @> '[{"status": "failed"}]'::jsonb
            order by cp.updated_at desc`),
      ]);

      const { granularity, buckets, bucketOf } = bucketsOf(from, to);
      const publishedBy = new Map(published.map((row) => [row.workspace_id, row]));
      const leadBy = new Map(lead.map((row) => [row.workspace_id, row]));
      const openBy = new Map(open.map((row) => [row.workspace_id, row]));
      const rangeBy = group(rangePosts);
      const statesBy = group(states);
      const failedBy = group(failed);
      const missedBy = group(missed);
      const reviewBy = group(review);
      const channelsBy = group(channels);
      const progressBy = group(progress);

      const entries: PortfolioWorkspace[] = workspaces.map((workspace) => {
        const id = workspace.id;
        const pub = publishedBy.get(id);
        const openRow = openBy.get(id);
        const own = channelsBy.get(id) ?? [];

        const series = { views: buckets.map(() => 0), posts: buckets.map(() => 0) };
        const views = { inRange: 0, previous: 0, measuredPosts: 0, measuredPrevious: 0 };
        let inRange = 0;
        let previous = 0;
        for (const row of rangeBy.get(id) ?? []) {
          const time = toDate(row.published_at)?.getTime() ?? 0;
          const count = row.views === null ? null : Number(row.views);
          if (time < from.getTime()) {
            previous += 1;
            if (count !== null) {
              views.previous += count;
              views.measuredPrevious += 1;
            }
            continue;
          }
          inRange += 1;
          const index = bucketOf(time);
          if (index >= 0 && index < buckets.length) {
            series.posts[index] = (series.posts[index] ?? 0) + 1;
            series.views[index] = (series.views[index] ?? 0) + (count ?? 0);
          }
          if (count !== null) {
            views.inRange += count;
            views.measuredPosts += 1;
          }
        }

        const pipeline = { ideas: 0, inProduction: 0, review: 0, approved: 0, scheduled: 0 };
        for (const row of statesBy.get(id) ?? []) {
          if (row.state === "idea") pipeline.ideas += row.count;
          else if (IN_PRODUCTION.has(row.state)) pipeline.inProduction += row.count;
          else if (row.state === "review") pipeline.review += row.count;
          else if (row.state === "approved") pipeline.approved += row.count;
          else if (row.state === "scheduled") pipeline.scheduled += row.count;
        }
        const openItems =
          pipeline.ideas +
          pipeline.inProduction +
          pipeline.review +
          pipeline.approved +
          pipeline.scheduled;

        const until = toDate(openRow?.until ?? null);
        const runwayDays =
          until === null ? null : calendarDaysBetween(now, until, workspace.timeZone);

        const failedRows = failedBy.get(id) ?? [];
        const firstFailed = failedRows[0];
        const missedRows = missedBy.get(id) ?? [];
        const firstReview = reviewBy.get(id)?.[0];
        const failedProgress = (progressBy.get(id) ?? []).filter(
          (row) => progressStage(row.steps).health === "failed",
        );
        const firstProgress = failedProgress[0];
        const failedStep: ProgressStepKey | undefined = firstProgress?.steps.find(
          (step) => step.status === "failed",
        )?.key;

        const facts: WorkspaceFacts = {
          workspaceId: id,
          archived: workspace.status === "archived",
          now,
          channels: {
            total: own.length,
            reauth: own
              .filter((row) => row.status === "needs_reauth")
              .map((row) => ({
                id: row.id,
                name: row.display_name,
                platform: row.platform,
                blocking: row.blocking,
              })),
          },
          published: {
            allTime: pub?.all_time ?? 0,
            lastAt: toDate(pub?.last_at ?? null),
            inPostingWindow: pub?.posting_window ?? 0,
            last7d: pub?.last7d ?? 0,
          },
          lead: {
            posts: leadBy.get(id)?.posts ?? 0,
            medianHours: leadBy.get(id)?.median_hours ?? null,
          },
          open: { posts: openRow?.posts ?? 0, until },
          runwayDays,
          pipeline: {
            open: openItems,
            ideas: pipeline.ideas,
            approved: pipeline.approved,
            review: pipeline.review,
          },
          failed: {
            count: failedRows.length,
            first: firstFailed
              ? {
                  title: firstFailed.title,
                  at: toDate(firstFailed.scheduled_at),
                  platform: firstFailed.platform,
                  error: firstFailed.error,
                }
              : null,
          },
          missed: {
            count: missedRows.length,
            first: missedRows[0]
              ? { title: missedRows[0].title, at: toDate(missedRows[0].at) }
              : null,
          },
          review: {
            first: firstReview ? { title: firstReview.title, at: toDate(firstReview.at) } : null,
          },
          failedSteps: {
            count: failedProgress.length,
            first:
              firstProgress && failedStep
                ? { title: firstProgress.title, at: null, stepKey: failedStep }
                : null,
          },
        };
        const { mode, health, tasks } = workspaceHealth(facts);

        return {
          workspace,
          channels: {
            total: own.length,
            needsReauth: facts.channels.reauth.length,
            platforms: [...new Set(own.map((row) => row.platform))],
          },
          published: {
            allTime: facts.published.allTime,
            items: pub?.items ?? 0,
            inRange,
            previous,
            lastAt: toIso(pub?.last_at ?? null),
          },
          views: {
            inRange: views.measuredPosts > 0 ? views.inRange : null,
            previous: views.measuredPrevious > 0 ? views.previous : null,
            measuredPosts: views.measuredPosts,
          },
          series,
          runway: {
            mode,
            openPosts: openRow?.posts ?? 0,
            openItems: openRow?.items ?? 0,
            nextPostAt: toIso(openRow?.next_at ?? null),
            scheduledUntil: toIso(openRow?.until ?? null),
            days: runwayDays,
            postsLast7d: facts.published.last7d,
          },
          pipeline,
          health,
          tasks,
        };
      });

      const active = entries.filter((entry) => entry.workspace.status === "active");
      const sum = (pick: (entry: PortfolioWorkspace) => number) =>
        active.reduce((total, entry) => total + pick(entry), 0);
      const measured = (pick: (entry: PortfolioWorkspace) => number | null) => {
        const values = active.map(pick).filter((value): value is number => value !== null);
        return values.length === 0 ? null : values.reduce((total, value) => total + value, 0);
      };
      const health = Object.fromEntries(
        PORTFOLIO_HEALTH_STATES.map((state) => [
          state,
          entries.filter((entry) => entry.health === state).length,
        ]),
      ) as Record<PortfolioHealthState, number>;
      const nextPostAt =
        active
          .map((entry) => entry.runway.nextPostAt)
          .filter((value): value is string => value !== null)
          .sort()[0] ?? null;

      return {
        generatedAt: now.toISOString(),
        from: from.toISOString(),
        to: to.toISOString(),
        granularity,
        buckets,
        totals: {
          active: active.length,
          archived: entries.length - active.length,
          posting: active.filter(
            (entry) =>
              entry.published.lastAt !== null &&
              now.getTime() - Date.parse(entry.published.lastAt) <=
                PORTFOLIO_HEALTH.postingDays * DAY,
          ).length,
          health,
          views: measured((entry) => entry.views.inRange),
          posts: sum((entry) => entry.published.inRange),
          postsAllTime: sum((entry) => entry.published.allTime),
          previous: {
            views: measured((entry) => entry.views.previous),
            posts: sum((entry) => entry.published.previous),
          },
          openPosts: sum((entry) => entry.runway.openPosts),
          nextPostAt,
          ideas: sum((entry) => entry.pipeline.ideas),
          review: sum((entry) => entry.pipeline.review),
          tasks: sum((entry) => entry.tasks.length),
        },
        workspaces: entries,
      };
    },
  };
}
