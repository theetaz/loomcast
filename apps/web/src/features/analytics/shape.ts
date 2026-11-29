import type {
  AnalyticsAggregate,
  AnalyticsOverview,
  Platform,
  PostMetrics,
  PostPerformance,
} from "@loomcast/contracts";
import { formatDay, formatMonth } from "./format";
import { orderPlatforms } from "./platforms";

// Shapes the API's analytics into the rows the charts draw. Kept apart from the components so
// every figure on screen can be tested on its own. Dates are UTC, like the API's daily rows.

const DAY_MS = 24 * 60 * 60_000;

/** How the views trend groups publish days: by day up to 45 days, by week up to 200, else month. */
export type Granularity = "day" | "week" | "month";

export function granularityFor(fromMs: number, toMs: number): Granularity {
  const days = (toMs - fromMs) / DAY_MS;
  if (days <= 45) return "day";
  if (days <= 200) return "week";
  return "month";
}

/** The UTC start of the day, week (from Monday) or month holding `time`. */
export function bucketStart(time: number, granularity: Granularity): number {
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  if (granularity === "month") return Date.UTC(year, month, 1);
  const day = Date.UTC(year, month, date.getUTCDate());
  if (granularity === "day") return day;
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return day - sinceMonday * DAY_MS;
}

function nextBucket(start: number, granularity: Granularity): number {
  if (granularity === "day") return start + DAY_MS;
  if (granularity === "week") return start + 7 * DAY_MS;
  const date = new Date(start);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

export interface Bucket {
  start: number;
  /** For tooltips and table rows: `Oct 3`, `Week of Oct 3`, `Oct 2026`. */
  label: string;
  /** For axis ticks: `Oct 3`, `Oct`. */
  tick: string;
}

export function bucketLabel(start: number, granularity: Granularity): Bucket {
  if (granularity === "month") {
    return { start, label: formatMonth(start), tick: formatMonth(start, true) };
  }
  const day = formatDay(start);
  return { start, label: granularity === "week" ? `Week of ${day}` : day, tick: day };
}

/** Every bucket from the one holding `fromMs` up to `toMs` (exclusive). */
export function bucketsBetween(fromMs: number, toMs: number, granularity: Granularity): Bucket[] {
  const buckets: Bucket[] = [];
  for (let start = bucketStart(fromMs, granularity); start < toMs; ) {
    buckets.push(bucketLabel(start, granularity));
    start = nextBucket(start, granularity);
  }
  return buckets;
}

/** Whether a platform's posts report views at all: the median needs one post that does. */
export function reportsViews(totals: AnalyticsAggregate): boolean {
  return totals.medianViews !== null;
}

/** One bucket of the trend: views of the posts published in it, per platform that reports them. */
export type TrendRow = Bucket & { posts: number; views: number } & Partial<
    Record<Platform, number>
  >;

export interface ViewsTrend {
  granularity: Granularity;
  rows: TrendRow[];
  /** Platforms drawn, in the fixed contract order so their colours never move. */
  platforms: Platform[];
  /** Platforms with posts in the range that report no views: named, never drawn as zero. */
  silent: Platform[];
  /** Buckets with at least one post. */
  activeBuckets: number;
}

/**
 * The overview's daily rows grouped into days, weeks or months across the whole range, with the
 * views of each bucket's posts per platform (zero where nothing went live). Platforms whose posts
 * report no views are left out of the series and listed in `silent`.
 */
export function viewsTrend(
  overview: Pick<AnalyticsOverview, "from" | "to" | "daily" | "platforms">,
): ViewsTrend {
  const fromMs = Date.parse(overview.from);
  const toMs = Date.parse(overview.to);
  const granularity = granularityFor(fromMs, toMs);
  const buckets = bucketsBetween(fromMs, toMs, granularity);
  const index = new Map(buckets.map((bucket, position) => [bucket.start, position]));
  const silentSet = new Set(
    overview.platforms
      .filter((entry) => !reportsViews(entry.totals))
      .map((entry) => entry.platform),
  );
  const platforms = orderPlatforms([
    ...overview.platforms.map((entry) => entry.platform),
    ...overview.daily.map((row) => row.platform),
  ]).filter((platform) => !silentSet.has(platform));
  const rows: TrendRow[] = buckets.map((bucket) => {
    const row: TrendRow = { ...bucket, posts: 0, views: 0 };
    for (const platform of platforms) row[platform] = 0;
    return row;
  });
  const active = new Set<number>();

  for (const entry of overview.daily) {
    const position = index.get(bucketStart(Date.parse(`${entry.date}T00:00:00Z`), granularity));
    const row = position === undefined ? undefined : rows[position];
    if (position === undefined || !row) continue;
    row.posts += entry.posts;
    active.add(position);
    if (silentSet.has(entry.platform)) continue;
    row[entry.platform] = (row[entry.platform] ?? 0) + entry.views;
    row.views += entry.views;
  }
  return {
    granularity,
    rows,
    platforms,
    silent: orderPlatforms(silentSet),
    activeBuckets: active.size,
  };
}

export interface ChannelShare {
  platform: Platform;
  posts: number;
  /** Null when the platform reports no views for these posts. */
  views: number | null;
  /** Share of the range's views, 0–1; null without views. */
  share: number | null;
  engagementRate: number | null;
}

/** Each platform's posts and views, most viewed first; platforms without view data last. */
export function channelShares(overview: Pick<AnalyticsOverview, "platforms">): ChannelShare[] {
  const total = overview.platforms.reduce(
    (sum, entry) => sum + (reportsViews(entry.totals) ? entry.totals.views : 0),
    0,
  );
  return overview.platforms
    .map(({ platform, totals }) => {
      const views = reportsViews(totals) ? totals.views : null;
      return {
        platform,
        posts: totals.posts,
        views,
        share: views === null || total === 0 ? null : views / total,
        engagementRate: views === null ? null : totals.engagementRate,
      };
    })
    .sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export interface WeekdayRow {
  day: (typeof WEEKDAYS)[number];
  name: (typeof WEEKDAY_NAMES)[number];
  posts: number;
  /** Publish dates on this weekday with posts. */
  dates: number;
  /**
   * The median, over this weekday's publish dates, of each date's views per post; null with
   * fewer than `WEEKDAY_MIN_DATES` dates. A median keeps one breakout post from crowning its day.
   */
  perPost: number | null;
}

export interface WeekdayViews {
  rows: WeekdayRow[];
  /** The day with the highest median, or null when there is too little to compare. */
  best: WeekdayRow | null;
  /** The best day's median over the median of every publish date. */
  lift: number | null;
}

/** A weekday needs this many publish dates for its median to mean something. */
export const WEEKDAY_MIN_DATES = 3;
/** Fewer weekdays with a median than this says nothing about the best day. */
export const WEEKDAY_MIN_DAYS = 3;

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

/**
 * Views per post by the UTC weekday a post went live, over the platforms that report views: each
 * publish date's views per post, then the median of those per weekday. The best day is only named
 * when enough weekdays have enough publish dates.
 */
export function weekdayViews(
  overview: Pick<AnalyticsOverview, "daily" | "platforms">,
): WeekdayViews {
  const silent = new Set(
    overview.platforms
      .filter((entry) => !reportsViews(entry.totals))
      .map((entry) => entry.platform),
  );
  const byDate = new Map<string, { posts: number; views: number }>();
  for (const entry of overview.daily) {
    if (silent.has(entry.platform)) continue;
    const sum = byDate.get(entry.date) ?? { posts: 0, views: 0 };
    sum.posts += entry.posts;
    sum.views += entry.views;
    byDate.set(entry.date, sum);
  }
  const perDay = WEEKDAYS.map(() => ({ posts: 0, averages: [] as number[] }));
  for (const [date, sum] of byDate) {
    const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
    const day = perDay[weekday];
    if (!day || sum.posts === 0) continue;
    day.posts += sum.posts;
    day.averages.push(sum.views / sum.posts);
  }
  const rows: WeekdayRow[] = perDay.map((day, index) => ({
    day: WEEKDAYS[index] ?? "Mon",
    name: WEEKDAY_NAMES[index] ?? "Monday",
    posts: day.posts,
    dates: day.averages.length,
    perPost: day.averages.length >= WEEKDAY_MIN_DATES ? median(day.averages) : null,
  }));
  const days = rows.filter((row) => row.perPost !== null).length;
  if (days < WEEKDAY_MIN_DAYS) return { rows, best: null, lift: null };
  const best = rows.reduce<WeekdayRow | null>(
    (top, row) => (row.perPost !== null && row.perPost > (top?.perPost ?? -1) ? row : top),
    null,
  );
  const overall = median(perDay.flatMap((day) => day.averages));
  return {
    rows,
    best,
    lift: best?.perPost != null && overall ? best.perPost / overall : null,
  };
}

export interface Change {
  direction: "up" | "down" | "flat";
  /** Already formatted: `18.2%` or `0.6 pt`. */
  text: string;
}

const changePercent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
const points = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

function directionOf(delta: number, threshold: number): Change["direction"] {
  if (Math.abs(delta) < threshold) return "flat";
  return delta > 0 ? "up" : "down";
}

/** The relative change from `previous` to `current`; null when there is nothing to compare. */
export function percentChange(current: number | null, previous: number | null): Change | null {
  if (current === null || previous === null || previous <= 0) return null;
  const ratio = (current - previous) / previous;
  return { direction: directionOf(ratio, 0.0005), text: changePercent.format(Math.abs(ratio)) };
}

/** The change between two rates in percentage points: `0.6 pt`. */
export function pointChange(current: number | null, previous: number | null): Change | null {
  if (current === null || previous === null) return null;
  const delta = (current - previous) * 100;
  return { direction: directionOf(delta, 0.05), text: `${points.format(Math.abs(delta))} pt` };
}

/** Views and posts per bucket, for the tiles' sparklines. */
export function trendSparks(trend: Pick<ViewsTrend, "rows">): { views: number[]; posts: number[] } {
  return {
    views: trend.rows.map((row) => row.views),
    posts: trend.rows.map((row) => row.posts),
  };
}

export type PostMeasure = "views" | "avgWatchMs";

/** One post as a bar: its value under its own platform's key, so bars take its colour. */
export type PostBarRow = {
  key: string;
  title: string;
  platform: Platform;
  publishedAt: string;
  tick: string;
  value: number | null;
} & Partial<Record<Platform, number>>;

/** Posts in publish order with their measure; a post without it keeps its slot, empty. */
export function postBars(posts: readonly PostPerformance[], measure: PostMeasure): PostBarRow[] {
  return [...posts]
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt) || a.postId.localeCompare(b.postId))
    .map((post) => {
      const value = post.metrics?.[measure] ?? null;
      const row: PostBarRow = {
        key: post.postId,
        title: post.title,
        platform: post.platform,
        publishedAt: post.publishedAt,
        tick: formatDay(Date.parse(post.publishedAt)),
        value,
      };
      if (value !== null) row[post.platform] = value;
      return row;
    });
}

/** Platforms that have a value in the bars, in the fixed order. */
export function barPlatforms(rows: readonly PostBarRow[]): Platform[] {
  return orderPlatforms(rows.filter((row) => row.value !== null).map((row) => row.platform));
}

/** Each top post's views as a share of the most viewed one, for the table's bars. */
export function topPostShares(posts: readonly PostPerformance[]): (number | null)[] {
  const top = Math.max(0, ...posts.map((post) => post.metrics?.views ?? 0));
  return posts.map((post) => {
    const views = post.metrics?.views ?? null;
    return views === null || top === 0 ? null : views / top;
  });
}

/** Whether a metric has enough captures for a trend line. */
export function canSpark(history: readonly PostMetrics[], key: keyof PostMetrics): boolean {
  return history.filter((capture) => capture[key] !== null).length >= 2;
}

export interface InteractionShare {
  key: "likes" | "comments" | "shares" | "saves";
  label: string;
  count: number;
  /** Share of all interactions, 0–1. */
  share: number;
}

const INTERACTIONS = [
  { key: "likes", label: "Likes" },
  { key: "shares", label: "Shares" },
  { key: "saves", label: "Saves" },
  { key: "comments", label: "Comments" },
] as const;

/**
 * The range's interactions by kind, most first. The totals count a metric a platform doesn't
 * report as zero, so a zero can't be told from "not reported": kinds at zero are left out.
 */
export function interactionShares(
  totals: Pick<AnalyticsAggregate, "likes" | "comments" | "shares" | "saves">,
): InteractionShare[] {
  const all = totals.likes + totals.comments + totals.shares + totals.saves;
  if (all === 0) return [];
  return INTERACTIONS.map(({ key, label }) => ({
    key,
    label,
    count: totals[key],
    share: totals[key] / all,
  }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);
}
