import type { ResearchLandscapePoint } from "@loomcast/contracts";

// The map's geometry, apart from its drawing so it tests without rendering: x is relevance to
// the niche (0 to 100), y one of three measures, bubble area the followers. Deterministic: the
// same data always draws the same picture, with no layout library.

/** What the map's y axis measures. */
export const MAP_METRICS = ["median_views", "breakout_rate", "posts_per_week"] as const;
export type MapMetric = (typeof MAP_METRICS)[number];

export const MAP_METRIC_LABELS: Record<MapMetric, string> = {
  median_views: "Median views",
  breakout_rate: "Breakout rate",
  posts_per_week: "Posts a week",
};

/** The drawing's box and the plot area inside it, in viewBox units. */
export interface MapBox {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** From `md` up the map is wide; under it a 4:3 box. */
export const WIDE_BOX: MapBox = {
  width: 800,
  height: 440,
  left: 56,
  right: 780,
  top: 16,
  bottom: 392,
};
export const NARROW_BOX: MapBox = {
  width: 600,
  height: 450,
  left: 48,
  right: 584,
  top: 16,
  bottom: 402,
};

/** Smallest and largest bubble radius, in viewBox units. */
export const BUBBLE_MIN = 5;
export const BUBBLE_MAX = 26;
/** A page posted a breakout this recently gets a ring. */
export const RING_DAYS = 14;

export interface MapTick {
  value: number;
  /** Position on its axis, in viewBox units. */
  at: number;
  label: string;
}

export interface MapPoint {
  point: ResearchLandscapePoint;
  x: number;
  y: number;
  r: number;
  ring: boolean;
}

export interface MapLayout {
  box: MapBox;
  points: MapPoint[];
  /** Pages the map cannot place: no relevance yet, or no value on the y axis. */
  unplaced: ResearchLandscapePoint[];
  xTicks: MapTick[];
  yTicks: MapTick[];
  /** Where the quadrant lines cross. */
  midX: number;
  midY: number;
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** A point's value on the y axis, or null when it has none the axis can show. */
export function metricValue(point: ResearchLandscapePoint, metric: MapMetric): number | null {
  switch (metric) {
    case "median_views":
      return point.medianViews !== null && point.medianViews > 0 ? point.medianViews : null;
    case "breakout_rate":
      return point.breakoutRate;
    case "posts_per_week":
      return point.postsPerWeek;
  }
}

/** A value of the metric as the axis and the card write it. */
export function formatMetric(metric: MapMetric, value: number): string {
  if (metric === "median_views") return compact.format(value);
  if (metric === "breakout_rate") return `${Math.round(value * 100)}%`;
  return decimal.format(value);
}

/** A round top for a linear axis: 1, 2, 2.5 or 5 times a power of ten. */
export function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((multiple) => multiple * power >= value) ?? 10;
  return step * power;
}

/** The y axis: a log scale by decades for views, a linear one from 0 otherwise. */
function yScale(metric: MapMetric, values: number[], box: MapBox) {
  const span = box.bottom - box.top;
  if (metric === "median_views") {
    const logs = values.map((value) => Math.log10(value));
    let low = Math.floor(Math.min(...logs, 4));
    let high = Math.ceil(Math.max(...logs, low + 1));
    if (high - low < 2) {
      low = Math.min(low, high - 2);
      high = low + Math.max(2, high - low);
    }
    const at = (value: number) => box.bottom - (span * (Math.log10(value) - low)) / (high - low);
    const ticks: MapTick[] = [];
    for (let power = low; power <= high; power += 1) {
      const value = 10 ** power;
      ticks.push({ value, at: at(value), label: compact.format(value) });
    }
    return { at, ticks, mid: at(10 ** ((low + high) / 2)) };
  }
  const top =
    metric === "breakout_rate"
      ? Math.min(1, niceCeil(Math.max(...values, 0.1)))
      : niceCeil(Math.max(...values, 1));
  const at = (value: number) => box.bottom - (span * value) / top;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((share) => ({
    value: share * top,
    at: at(share * top),
    label: formatMetric(metric, share * top),
  }));
  return { at, ticks, mid: at(top / 2) };
}

/**
 * Where each page goes: x from relevance, y from the metric, the radius from the square root of
 * followers (so the area follows them), a ring for a breakout in the last 14 days. Bigger
 * bubbles are drawn first, so small ones stay on top.
 */
export function mapLayout(
  data: readonly ResearchLandscapePoint[],
  metric: MapMetric,
  box: MapBox,
  now: number,
): MapLayout {
  const placed = data.filter(
    (point) => point.relevance !== null && metricValue(point, metric) !== null,
  );
  const unplaced = data.filter((point) => !placed.includes(point));
  const values = placed.map((point) => metricValue(point, metric) as number);
  const y = yScale(metric, values, box);
  const x = (relevance: number) => box.left + (box.right - box.left) * relevance;
  const maxFollowers = Math.max(1, ...placed.map((point) => point.followers ?? 0));
  const points = placed
    .map((point) => ({
      point,
      x: x(point.relevance as number),
      y: y.at(metricValue(point, metric) as number),
      r:
        point.followers === null
          ? BUBBLE_MIN
          : BUBBLE_MIN + (BUBBLE_MAX - BUBBLE_MIN) * Math.sqrt(point.followers / maxFollowers),
      ring:
        point.lastBreakoutAt !== null &&
        now - Date.parse(point.lastBreakoutAt) <= RING_DAYS * 24 * 60 * 60 * 1000,
    }))
    .sort((a, b) => b.r - a.r || a.point.page.handle.localeCompare(b.point.page.handle));
  return {
    box,
    points,
    unplaced,
    xTicks: [0, 25, 50, 75, 100].map((value) => ({
      value,
      at: x(value / 100),
      label: String(value),
    })),
    yTicks: y.ticks,
    midX: x(0.5),
    midY: y.mid,
  };
}
