import type { AnalyticsAggregate, AnalyticsOverview, PostPerformance } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import {
  engagementRate,
  formatCount,
  formatFullCount,
  formatMetric,
  formatRate,
  formatWatch,
  NO_VALUE,
} from "@/features/analytics/format";
import { orderPlatforms, platformColor } from "@/features/analytics/platforms";
import {
  OverviewSearchSchema,
  previousRange,
  rangeOfDays,
  seriesRange,
} from "@/features/analytics/range";
import {
  barPlatforms,
  bucketStart,
  bucketsBetween,
  canSpark,
  channelShares,
  granularityFor,
  interactionShares,
  percentChange,
  pointChange,
  postBars,
  topPostShares,
  trendSparks,
  viewsTrend,
  weekdayViews,
} from "@/features/analytics/shape";
import { mockLivePost, overviewOf } from "@/mocks/analytics";
import { capture } from "./support/analytics";

const DAY_MS = 24 * 60 * 60_000;
const utc = (iso: string) => Date.parse(iso);

function totals(views: number, overrides: Partial<AnalyticsAggregate> = {}): AnalyticsAggregate {
  return {
    posts: 1,
    measuredPosts: 1,
    views,
    likes: 0,
    comments: 0,
    shares: 0,
    saves: 0,
    reach: 0,
    medianViews: views,
    engagementRate: views > 0 ? 0.05 : null,
    avgWatchMs: null,
    ...overrides,
  };
}

function overview(
  from: string,
  to: string,
  daily: AnalyticsOverview["daily"],
  platforms: AnalyticsOverview["platforms"] = [],
): Pick<AnalyticsOverview, "from" | "to" | "daily" | "platforms"> {
  return { from, to, daily, platforms };
}

function post(
  id: string,
  platform: PostPerformance["platform"],
  publishedAt: string,
  views: number | null,
  avgWatchMs: number | null = null,
): PostPerformance {
  return {
    ...mockLivePost({
      item: { id: `item-${id}`, workspaceId: "p", seriesId: null, title: `Post ${id}` },
      platform,
      publishedAt,
    }).post,
    postId: id,
    metrics:
      views === null && avgWatchMs === null
        ? null
        : capture(publishedAt, 24, views ?? 0, { views, avgWatchMs }),
  };
}

describe("analytics scales", () => {
  it("groups by day up to 45 days, by week up to 200 and by month beyond", () => {
    const from = utc("2026-01-01T00:00:00Z");
    expect(granularityFor(from, from + 30 * DAY_MS)).toBe("day");
    expect(granularityFor(from, from + 45 * DAY_MS)).toBe("day");
    expect(granularityFor(from, from + 90 * DAY_MS)).toBe("week");
    expect(granularityFor(from, from + 365 * DAY_MS)).toBe("month");
  });

  it("starts buckets on UTC days, Mondays and the first of the month", () => {
    const thursday = utc("2026-10-15T22:30:00Z");
    expect(new Date(bucketStart(thursday, "day")).toISOString()).toBe("2026-10-15T00:00:00.000Z");
    expect(new Date(bucketStart(thursday, "week")).toISOString()).toBe("2026-10-12T00:00:00.000Z");
    expect(new Date(bucketStart(thursday, "month")).toISOString()).toBe("2026-10-01T00:00:00.000Z");
    // A Sunday belongs to the week that started the Monday before.
    expect(new Date(bucketStart(utc("2026-10-18T12:00:00Z"), "week")).toISOString()).toBe(
      "2026-10-12T00:00:00.000Z",
    );
  });

  it("covers a range with every bucket, labelled for tooltips and ticks", () => {
    const days = bucketsBetween(utc("2026-09-14T00:00:00Z"), utc("2026-10-14T00:00:00Z"), "day");
    expect(days).toHaveLength(30);
    expect(days[0]).toMatchObject({ label: "Sep 14", tick: "Sep 14" });
    const weeks = bucketsBetween(utc("2026-07-16T00:00:00Z"), utc("2026-10-14T00:00:00Z"), "week");
    expect(weeks[0]?.label).toBe("Week of Jul 13");
    const months = bucketsBetween(
      utc("2025-10-14T00:00:00Z"),
      utc("2026-10-14T00:00:00Z"),
      "month",
    );
    expect(months).toHaveLength(13);
    expect(months[0]).toMatchObject({ label: "Oct 2025", tick: "Oct" });
  });

  it("zero-fills the trend per bucket and fixes the platform order", () => {
    const trend = viewsTrend(
      overview("2026-10-01T00:00:00.000Z", "2026-10-08T00:00:00.000Z", [
        { date: "2026-10-02", platform: "threads", posts: 1, views: 300 },
        { date: "2026-10-02", platform: "instagram", posts: 2, views: 1_000 },
        { date: "2026-10-05", platform: "instagram", posts: 1, views: 500 },
        // Outside the range: ignored.
        { date: "2026-10-09", platform: "instagram", posts: 1, views: 9_999 },
      ]),
    );
    expect(trend.granularity).toBe("day");
    expect(trend.rows).toHaveLength(7);
    expect(trend.platforms).toEqual(["instagram", "threads"]);
    expect(trend.rows.map((row) => row.instagram)).toEqual([0, 1_000, 0, 0, 500, 0, 0]);
    expect(trend.rows.map((row) => row.views)).toEqual([0, 1_300, 0, 0, 500, 0, 0]);
    expect(trend.rows[1]).toMatchObject({ label: "Oct 2", threads: 300, posts: 3 });
    expect(trend.activeBuckets).toBe(2);
    expect(trendSparks(trend).posts).toEqual([0, 3, 0, 0, 1, 0, 0]);
  });

  it("adds days into weeks", () => {
    const trend = viewsTrend(
      overview("2026-07-16T00:00:00.000Z", "2026-10-14T00:00:00.000Z", [
        { date: "2026-10-12", platform: "facebook", posts: 1, views: 100 },
        { date: "2026-10-13", platform: "facebook", posts: 2, views: 50 },
      ]),
    );
    expect(trend.granularity).toBe("week");
    expect(trend.rows.at(-1)).toMatchObject({ facebook: 150, posts: 3, views: 150 });
    expect(trend.activeBuckets).toBe(1);
  });

  it("leaves platforms that report no views out of the trend instead of drawing zeros", () => {
    const trend = viewsTrend(
      overview(
        "2026-10-01T00:00:00.000Z",
        "2026-10-04T00:00:00.000Z",
        [
          { date: "2026-10-02", platform: "facebook", posts: 3, views: 0 },
          { date: "2026-10-02", platform: "instagram", posts: 1, views: 800 },
        ],
        [
          { platform: "facebook", totals: totals(0, { posts: 3, medianViews: null }) },
          { platform: "instagram", totals: totals(800) },
        ],
      ),
    );
    expect(trend.platforms).toEqual(["instagram"]);
    expect(trend.silent).toEqual(["facebook"]);
    expect(trend.rows[1]).not.toHaveProperty("facebook");
    // Its posts still count.
    expect(trend.rows[1]).toMatchObject({ posts: 4, views: 800 });
  });
});

describe("analytics breakdowns", () => {
  it("shares views per channel, most first, with no share for a platform without views", () => {
    const shares = channelShares({
      platforms: [
        { platform: "facebook", totals: totals(0, { posts: 5, medianViews: null }) },
        { platform: "instagram", totals: totals(750, { engagementRate: 0.04 }) },
        { platform: "threads", totals: totals(250) },
      ],
    });
    expect(shares).toEqual([
      { platform: "instagram", posts: 1, views: 750, share: 0.75, engagementRate: 0.04 },
      { platform: "threads", posts: 1, views: 250, share: 0.25, engagementRate: 0.05 },
      { platform: "facebook", posts: 5, views: null, share: null, engagementRate: null },
    ]);
  });

  it("names the best publish day by the median of each date, not by one breakout", () => {
    const daily: AnalyticsOverview["daily"] = [
      // Saturdays: one breakout among quiet days.
      { date: "2026-10-03", platform: "instagram", posts: 1, views: 90_000 },
      { date: "2026-10-10", platform: "instagram", posts: 1, views: 100 },
      { date: "2026-10-17", platform: "instagram", posts: 1, views: 120 },
      // Tuesdays: steady.
      { date: "2026-10-06", platform: "instagram", posts: 2, views: 1_000 },
      { date: "2026-10-13", platform: "instagram", posts: 2, views: 1_200 },
      { date: "2026-10-20", platform: "instagram", posts: 1, views: 400 },
      // Thursdays.
      { date: "2026-10-08", platform: "instagram", posts: 2, views: 600 },
      { date: "2026-10-15", platform: "instagram", posts: 1, views: 200 },
      { date: "2026-10-22", platform: "instagram", posts: 1, views: 350 },
      // Fridays: too few dates for a median.
      { date: "2026-10-16", platform: "instagram", posts: 1, views: 5_000 },
      // A platform without views is left out.
      { date: "2026-10-09", platform: "facebook", posts: 9, views: 0 },
    ];
    const result = weekdayViews({
      daily,
      platforms: [
        { platform: "instagram", totals: totals(93_420) },
        { platform: "facebook", totals: totals(0, { medianViews: null }) },
      ],
    });
    const byDay = Object.fromEntries(result.rows.map((row) => [row.day, row]));
    expect(byDay.Sat).toMatchObject({ posts: 3, dates: 3, perPost: 120 });
    expect(byDay.Tue).toMatchObject({ posts: 5, dates: 3, perPost: 500 });
    expect(byDay.Thu).toMatchObject({ posts: 4, dates: 3, perPost: 300 });
    expect(byDay.Fri).toMatchObject({ posts: 1, dates: 1, perPost: null });
    expect(byDay.Mon).toMatchObject({ posts: 0, perPost: null });
    expect(result.best?.name).toBe("Tuesday");
    // Dates' views per post: 100, 120, 200, 300, 350, 400, 500, 600, 5,000, 90,000 → median 375.
    expect(result.lift).toBeCloseTo(500 / 375);
  });

  it("needs enough posts over enough weekdays before naming a best day", () => {
    const result = weekdayViews({
      daily: [
        { date: "2026-10-05", platform: "instagram", posts: 4, views: 5_000 },
        { date: "2026-10-06", platform: "instagram", posts: 4, views: 5_000 },
        { date: "2026-10-13", platform: "instagram", posts: 4, views: 5_000 },
      ],
      platforms: [{ platform: "instagram", totals: totals(5_000) }],
    });
    expect(result.best).toBeNull();
    expect(result.lift).toBeNull();
  });

  it("states changes as percentages and rate changes as points", () => {
    expect(percentChange(61_400, 52_000)).toEqual({ direction: "up", text: "18.1%" });
    expect(percentChange(50, 100)).toEqual({ direction: "down", text: "50%" });
    expect(percentChange(100, 100)).toEqual({ direction: "flat", text: "0%" });
    // Nothing to compare with: no change at all, never an invented one.
    expect(percentChange(100, 0)).toBeNull();
    expect(percentChange(null, 100)).toBeNull();
    expect(pointChange(0.042, 0.036)).toEqual({ direction: "up", text: "0.6 pt" });
    expect(pointChange(0.04, null)).toBeNull();
  });

  it("orders posts into bars under their platform, keeping slots without a value empty", () => {
    const rows = postBars(
      [
        post("b", "threads", "2026-10-05T12:00:00.000Z", 1_200, null),
        post("a", "instagram", "2026-10-02T12:00:00.000Z", 4_000, 12_500),
      ],
      "avgWatchMs",
    );
    expect(rows.map((row) => [row.key, row.value, row.tick])).toEqual([
      ["a", 12_500, "Oct 2"],
      ["b", null, "Oct 5"],
    ]);
    expect(rows[0]?.instagram).toBe(12_500);
    expect(rows[1]).not.toHaveProperty("threads");
    expect(barPlatforms(rows)).toEqual(["instagram"]);
  });

  it("splits interactions by kind and leaves out kinds at zero", () => {
    expect(interactionShares({ likes: 60, comments: 0, shares: 30, saves: 10 })).toEqual([
      { key: "likes", label: "Likes", count: 60, share: 0.6 },
      { key: "shares", label: "Shares", count: 30, share: 0.3 },
      { key: "saves", label: "Saves", count: 10, share: 0.1 },
    ]);
    expect(interactionShares({ likes: 0, comments: 0, shares: 0, saves: 0 })).toEqual([]);
  });

  it("measures top posts against the most viewed one", () => {
    expect(
      topPostShares([
        post("a", "instagram", "2026-10-02T12:00:00.000Z", 4_000),
        post("b", "threads", "2026-10-02T12:00:00.000Z", 1_000),
        post("c", "facebook", "2026-10-02T12:00:00.000Z", null),
      ]),
    ).toEqual([1, 0.25, null]);
  });
});

describe("analytics formatting", () => {
  it("formats counts, rates and watch time", () => {
    expect(formatCount(842)).toBe("842");
    expect(formatCount(12_904)).toBe("12.9K");
    expect(formatCount(4_200_000)).toBe("4.2M");
    expect(formatCount(null)).toBe(NO_VALUE);
    expect(formatFullCount(12_904)).toBe("12,904");
    expect(formatRate(0.0482)).toBe("4.8%");
    expect(formatRate(null)).toBe(NO_VALUE);
    expect(formatWatch(12_400)).toBe("12.4 s");
    expect(formatWatch(65_000)).toBe("1:05 min");
    expect(formatMetric("avgWatchMs", 9_000)).toBe("9.0 s");
    expect(formatMetric("views", 12_904, true)).toBe("12,904");
  });

  it("computes engagement from one capture", () => {
    const metrics = capture("2026-10-01T12:00:00.000Z", 24, 1_000, { saves: 10 });
    // 50 likes, 10 comments, 10 shares and 10 saves over 1,000 views.
    expect(engagementRate(metrics)).toBeCloseTo(0.08);
    expect(engagementRate({ ...metrics, views: 0 })).toBeNull();
    expect(engagementRate(null)).toBeNull();
  });

  it("keeps platform colours fixed whatever is on screen", () => {
    expect(platformColor("instagram")).toBe("var(--chart-1)");
    expect(platformColor("facebook")).toBe("var(--chart-2)");
    expect(orderPlatforms(["threads", "facebook", "threads"])).toEqual(["facebook", "threads"]);
  });

  it("draws a capture trend only from two captures that report the metric", () => {
    const first = capture("2026-10-02T12:00:00.000Z", 1, 120);
    expect(canSpark([first], "views")).toBe(false);
    expect(canSpark([first, capture("2026-10-02T12:00:00.000Z", 6, 400)], "views")).toBe(true);
    expect(canSpark([first, capture("2026-10-02T12:00:00.000Z", 6, 400)], "saves")).toBe(false);
  });
});

describe("analytics ranges", () => {
  it("covers whole UTC days ending with today", () => {
    const now = utc("2026-10-13T15:20:00Z");
    expect(rangeOfDays(30, now)).toEqual({
      from: "2026-09-14T00:00:00.000Z",
      to: "2026-10-14T00:00:00.000Z",
    });
    expect(seriesRange("all", now)).toEqual({});
    expect(seriesRange("90d", now)).toEqual(rangeOfDays(90, now));
    // The period before ends where the range starts and is as long.
    expect(previousRange("30d", now)).toEqual({
      from: "2026-08-15T00:00:00.000Z",
      to: "2026-09-14T00:00:00.000Z",
    });
  });

  it("drops unknown search values instead of failing", () => {
    expect(OverviewSearchSchema.parse({ range: "5y", workspace: "nope" })).toEqual({});
    expect(OverviewSearchSchema.parse({ range: "90d" })).toEqual({ range: "90d" });
  });
});

describe("mock analytics", () => {
  it("groups daily views by UTC publish day and ranks the top posts", () => {
    const item = { id: "i", workspaceId: "p", seriesId: null, title: "Late night" };
    // 23:30 at UTC-5 is the next day in UTC.
    const late = mockLivePost({
      item,
      platform: "instagram",
      publishedAt: "2026-10-03T04:30:00.000Z",
      history: [capture("2026-10-03T04:30:00.000Z", 24, 700)],
    });
    const early = mockLivePost({
      item,
      platform: "instagram",
      publishedAt: "2026-10-03T20:00:00.000Z",
      history: [capture("2026-10-03T20:00:00.000Z", 24, 300)],
    });
    const pending = mockLivePost({
      item,
      platform: "threads",
      publishedAt: "2026-10-04T08:00:00.000Z",
    });
    const result = overviewOf(
      [late, early, pending],
      "2026-10-01T00:00:00.000Z",
      "2026-10-08T00:00:00.000Z",
    );
    expect(result.daily).toEqual([
      { date: "2026-10-03", platform: "instagram", posts: 2, views: 1_000 },
      { date: "2026-10-04", platform: "threads", posts: 1, views: 0 },
    ]);
    expect(result.totals).toMatchObject({
      posts: 3,
      measuredPosts: 2,
      views: 1_000,
      medianViews: 500,
    });
    expect(result.topPosts.map((post) => post.metrics?.views ?? null)).toEqual([700, 300, null]);
    expect(result.platforms.map((entry) => entry.platform)).toEqual(["instagram", "threads"]);
  });
});
