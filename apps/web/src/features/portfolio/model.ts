import type { Portfolio, PortfolioWorkspace } from "@loomcast/contracts";
import { z } from "zod";
import { formatDay } from "@/features/analytics/format";
import { HEALTH_ORDER } from "./health";
import { DEFAULT_PORTFOLIO_RANGE, PORTFOLIO_RANGES, type PortfolioRange } from "./queries";

// What the portfolio page derives from the response: its address, the workspace order, the chart
// colours and the chart rows. Pure, so it is tested without rendering.

export const PORTFOLIO_SORTS = [
  "attention",
  "name",
  "published",
  "views",
  "scheduled",
  "ideas",
] as const;
export type PortfolioSortKey = (typeof PORTFOLIO_SORTS)[number];
const SORT_VALUES = PORTFOLIO_SORTS.flatMap((key) => [key, `-${key}`]) as [string, ...string[]];

export const PORTFOLIO_METRICS = { views: "Views", posts: "Posts published" } as const;
export type PortfolioMetric = keyof typeof PORTFOLIO_METRICS;

/** `/workspaces?range=&metric=&sort=&show=&archived=`; every value optional, a bad one dropped. */
export const PortfolioSearchSchema = z.object({
  range: z
    .enum(Object.keys(PORTFOLIO_RANGES) as [PortfolioRange, ...PortfolioRange[]])
    .optional()
    .catch(undefined),
  metric: z.enum(["views", "posts"]).optional().catch(undefined),
  sort: z.enum(SORT_VALUES).optional().catch(undefined),
  show: z.enum(["attention"]).optional().catch(undefined),
  archived: z.boolean().optional().catch(undefined),
});
export type PortfolioSearch = z.infer<typeof PortfolioSearchSchema>;

export interface PortfolioView {
  range: PortfolioRange;
  metric: PortfolioMetric;
  sort: { key: PortfolioSortKey; reverse: boolean };
  attentionOnly: boolean;
  archived: boolean;
}

export function portfolioView(search: PortfolioSearch): PortfolioView {
  const raw = search.sort ?? "attention";
  const reverse = raw.startsWith("-");
  return {
    range: search.range ?? DEFAULT_PORTFOLIO_RANGE,
    metric: search.metric ?? "views",
    sort: { key: (reverse ? raw.slice(1) : raw) as PortfolioSortKey, reverse },
    attentionOnly: search.show === "attention",
    archived: search.archived ?? false,
  };
}

/** The search for a view, leaving defaults out so the address stays short. */
export function portfolioSearch(view: PortfolioView): PortfolioSearch {
  const sort = `${view.sort.reverse ? "-" : ""}${view.sort.key}`;
  return {
    ...(view.range === DEFAULT_PORTFOLIO_RANGE ? {} : { range: view.range }),
    ...(view.metric === "views" ? {} : { metric: view.metric }),
    ...(sort === "attention" ? {} : { sort }),
    ...(view.attentionOnly ? { show: "attention" as const } : {}),
    ...(view.archived ? { archived: true } : {}),
  };
}

const byName = (a: PortfolioWorkspace, b: PortfolioWorkspace) =>
  a.workspace.name.localeCompare(b.workspace.name);

/** Most to least in each key's natural direction; `reverse` flips it. Ties go by name. */
const COMPARE: Record<PortfolioSortKey, (a: PortfolioWorkspace, b: PortfolioWorkspace) => number> =
  {
    attention: (a, b) =>
      HEALTH_ORDER.indexOf(a.health) - HEALTH_ORDER.indexOf(b.health) ||
      b.tasks.length - a.tasks.length ||
      (b.views.inRange ?? -1) - (a.views.inRange ?? -1),
    name: (a, b) => byName(a, b),
    published: (a, b) => b.published.allTime - a.published.allTime,
    views: (a, b) => (b.views.inRange ?? -1) - (a.views.inRange ?? -1),
    // Soonest to run out first: nothing scheduled, then the shortest runway.
    scheduled: (a, b) =>
      (a.runway.scheduledUntil ?? "").localeCompare(b.runway.scheduledUntil ?? ""),
    ideas: (a, b) => b.pipeline.ideas - a.pipeline.ideas,
  };

/** Active workspaces in the chosen order; archived ones after them, by name, when shown. */
export function sortWorkspaces(
  workspaces: readonly PortfolioWorkspace[],
  sort: PortfolioView["sort"],
): PortfolioWorkspace[] {
  const compare = COMPARE[sort.key];
  const active = workspaces
    .filter((entry) => entry.workspace.status === "active")
    .sort((a, b) => (sort.reverse ? -1 : 1) * (compare(a, b) || 0) || byName(a, b));
  const archived = workspaces.filter((entry) => entry.workspace.status === "archived").sort(byName);
  return [...active, ...archived];
}

/** A line of the performance chart: one workspace, or the rest summed. */
export interface ChartLine {
  key: string;
  label: string;
  color: string;
  workspaceIds: string[];
}

const SLOTS = 5;

/**
 * The lines of the chart and their colours. Active workspaces that ever published are ranked by
 * posts published all time (so a workspace keeps its colour across ranges and visits); up to five
 * get a line each, and beyond that the fifth line sums the rest.
 */
export function chartLines(portfolio: Portfolio): ChartLine[] {
  const ranked = portfolio.workspaces
    .filter((entry) => entry.workspace.status === "active" && entry.published.allTime > 0)
    .sort((a, b) => b.published.allTime - a.published.allTime || byName(a, b));
  const own = ranked.length > SLOTS ? ranked.slice(0, SLOTS - 1) : ranked;
  const rest = ranked.length > SLOTS ? ranked.slice(SLOTS - 1) : [];
  const lines: ChartLine[] = own.map((entry, index) => ({
    key: `w${index + 1}`,
    label: entry.workspace.name,
    color: `var(--chart-${index + 1})`,
    workspaceIds: [entry.workspace.id],
  }));
  if (rest.length > 0) {
    lines.push({
      key: "other",
      label: `${rest.length} other workspaces`,
      color: `var(--chart-${SLOTS})`,
      workspaceIds: rest.map((entry) => entry.workspace.id),
    });
  }
  return lines;
}

export interface ChartRow {
  start: string;
  tick: string;
  label: string;
  [line: string]: number | string;
}

const dayTime = (day: string) => Date.parse(`${day}T00:00:00Z`);
const longDay = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** One row per bucket, with each line's value of `metric`. */
export function chartRows(
  portfolio: Portfolio,
  lines: readonly ChartLine[],
  metric: PortfolioMetric,
): ChartRow[] {
  const byId = new Map(portfolio.workspaces.map((entry) => [entry.workspace.id, entry]));
  return portfolio.buckets.map((start, index) => {
    const row: ChartRow = {
      start,
      tick: formatDay(dayTime(start)),
      label:
        portfolio.granularity === "day"
          ? longDay.format(dayTime(start))
          : `Week of ${longDay.format(dayTime(start))}`,
    };
    for (const line of lines) {
      row[line.key] = line.workspaceIds.reduce(
        (sum, id) => sum + (byId.get(id)?.series[metric][index] ?? 0),
        0,
      );
    }
    return row;
  });
}

/** Each line's total for the range. */
export function lineTotals(rows: readonly ChartRow[], lines: readonly ChartLine[]) {
  return new Map(
    lines.map((line) => [line.key, rows.reduce((sum, row) => sum + Number(row[line.key] ?? 0), 0)]),
  );
}

/** Bucket-wise sums over active workspaces, for a tile's sparkline. */
export function totalSeries(portfolio: Portfolio, metric: PortfolioMetric): number[] {
  return portfolio.buckets.map((_, index) =>
    portfolio.workspaces
      .filter((entry) => entry.workspace.status === "active")
      .reduce((sum, entry) => sum + (entry.series[metric][index] ?? 0), 0),
  );
}

/** "4 of 6 workspaces are posting. 2 need attention." */
export function summarySentence(totals: Portfolio["totals"]): string {
  if (totals.active === 0) return "No active workspaces.";
  const flagged = totals.health.at_risk + totals.health.attention;
  const posting =
    totals.active === 1
      ? totals.posting === 1
        ? "Your workspace is posting."
        : "Your workspace isn't posting yet."
      : `${totals.posting} of ${totals.active} workspaces are posting.`;
  const attention =
    flagged === 0
      ? " Everything is on track."
      : ` ${flagged} ${flagged === 1 ? "needs" : "need"} attention.`;
  return `${posting}${attention}`;
}

/** The change from `previous` to `current` as a share, or null when there is nothing to compare. */
export function change(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return (current - previous) / previous;
}
