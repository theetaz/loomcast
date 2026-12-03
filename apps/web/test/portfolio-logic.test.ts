import type { Portfolio, PortfolioWorkspace } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import {
  change,
  chartLines,
  chartRows,
  lineTotals,
  PortfolioSearchSchema,
  portfolioSearch,
  portfolioView,
  sortWorkspaces,
  summarySentence,
} from "@/features/portfolio/model";
import { mockWorkspace } from "@/mocks/db";

function entry(
  name: string,
  overrides: Partial<Omit<PortfolioWorkspace, "workspace">> & { archived?: boolean } = {},
): PortfolioWorkspace {
  const { archived, ...rest } = overrides;
  return {
    workspace: mockWorkspace({
      name,
      slug: name.toLowerCase().replaceAll(" ", "-"),
      status: archived ? "archived" : "active",
    }),
    channels: { total: 1, needsReauth: 0, platforms: ["instagram"] },
    published: { allTime: 10, items: 10, inRange: 2, previous: 1, lastAt: null },
    views: { inRange: 100, previous: 50, measuredPosts: 2 },
    series: { views: [40, 60], posts: [1, 1] },
    runway: {
      mode: "planned",
      openPosts: 3,
      openItems: 3,
      nextPostAt: null,
      scheduledUntil: "2026-12-09T10:00:00.000Z",
      days: 6,
      postsLast7d: 2,
    },
    pipeline: { ideas: 8, inProduction: 0, review: 0, approved: 0, scheduled: 3 },
    health: "on_track",
    tasks: [],
    ...rest,
  };
}

function portfolio(workspaces: PortfolioWorkspace[]): Portfolio {
  return {
    generatedAt: "2026-12-03T16:00:00.000Z",
    from: "2026-12-02T00:00:00.000Z",
    to: "2026-12-04T00:00:00.000Z",
    granularity: "day",
    buckets: ["2026-12-02", "2026-12-03"],
    totals: {
      active: workspaces.length,
      archived: 0,
      posting: workspaces.length,
      health: { at_risk: 0, attention: 0, on_track: workspaces.length, not_set_up: 0, archived: 0 },
      views: 0,
      posts: 0,
      postsAllTime: 0,
      previous: { views: null, posts: 0 },
      openPosts: 0,
      nextPostAt: null,
      ideas: 0,
      review: 0,
      tasks: 0,
    },
    workspaces,
  };
}

describe("portfolio address", () => {
  it("drops bad values and leaves defaults out of the address", () => {
    const search = PortfolioSearchSchema.parse({ range: "1y", sort: "-views", show: "x" });
    expect(search).toEqual({ sort: "-views" });
    const view = portfolioView(search);
    expect(view).toEqual({
      range: "30d",
      metric: "views",
      sort: { key: "views", reverse: true },
      attentionOnly: false,
      archived: false,
    });
    expect(portfolioSearch(view)).toEqual({ sort: "-views" });
    expect(portfolioSearch({ ...view, sort: { key: "attention", reverse: false } })).toEqual({});
    expect(portfolioSearch({ ...view, range: "7d", metric: "posts", archived: true })).toEqual({
      range: "7d",
      metric: "posts",
      sort: "-views",
      archived: true,
    });
  });
});

describe("sortWorkspaces", () => {
  const risky = entry("Risky", { health: "at_risk", tasks: [{} as never, {} as never] });
  const busy = entry("Busy", {
    health: "attention",
    views: { inRange: 900, previous: null, measuredPosts: 1 },
  });
  const calm = entry("Calm", {
    pipeline: { ideas: 30, inProduction: 0, review: 0, approved: 0, scheduled: 0 },
  });
  const empty = entry("Empty", {
    health: "not_set_up",
    runway: { ...calm.runway, scheduledUntil: null, days: null, openPosts: 0 },
  });
  const gone = entry("Gone", { archived: true, health: "archived" });
  const all = [calm, gone, empty, busy, risky];
  const names = (list: PortfolioWorkspace[]) => list.map((item) => item.workspace.name);

  it("puts what needs attention first and archived workspaces last", () => {
    expect(names(sortWorkspaces(all, { key: "attention", reverse: false }))).toEqual([
      "Risky",
      "Busy",
      "Calm",
      "Empty",
      "Gone",
    ]);
  });

  it("sorts by each column in its natural direction and reverses", () => {
    expect(names(sortWorkspaces(all, { key: "ideas", reverse: false }))[0]).toBe("Calm");
    expect(names(sortWorkspaces(all, { key: "views", reverse: false }))[0]).toBe("Busy");
    expect(names(sortWorkspaces(all, { key: "scheduled", reverse: false }))[0]).toBe("Empty");
    expect(names(sortWorkspaces(all, { key: "name", reverse: true }))).toEqual([
      "Risky",
      "Empty",
      "Calm",
      "Busy",
      "Gone",
    ]);
  });
});

describe("chart lines", () => {
  it("colours workspaces by posts published all time and folds the rest into one line", () => {
    const workspaces = ["A", "B", "C", "D", "E", "F"].map((name, index) =>
      entry(name, {
        published: { allTime: 100 - index, items: 1, inRange: 1, previous: 0, lastAt: null },
        series: { views: [index, 1], posts: [1, 0] },
      }),
    );
    workspaces.push(
      entry("Silent", {
        published: { allTime: 0, items: 0, inRange: 0, previous: 0, lastAt: null },
      }),
    );
    const data = portfolio(workspaces);
    const lines = chartLines(data);
    expect(lines.map((line) => [line.label, line.color])).toEqual([
      ["A", "var(--chart-1)"],
      ["B", "var(--chart-2)"],
      ["C", "var(--chart-3)"],
      ["D", "var(--chart-4)"],
      ["2 other workspaces", "var(--chart-5)"],
    ]);
    const rows = chartRows(data, lines, "views");
    expect(rows[0]).toMatchObject({ start: "2026-12-02", w1: 0, w2: 1, other: 4 + 5 });
    expect(rows[1]?.label).toBe("Thu 3 Dec");
    expect(lineTotals(rows, lines).get("other")).toBe(9 + 2);
  });
});

describe("summary", () => {
  it("says how many workspaces post and how many need attention", () => {
    const totals = portfolio([]).totals;
    expect(
      summarySentence({
        ...totals,
        active: 6,
        posting: 4,
        health: { ...totals.health, at_risk: 1, attention: 1 },
      }),
    ).toBe("4 of 6 workspaces are posting. 2 need attention.");
    expect(summarySentence({ ...totals, active: 1, posting: 1 })).toBe(
      "Your workspace is posting. Everything is on track.",
    );
    expect(change(150, 100)).toBe(0.5);
    expect(change(150, 0)).toBeNull();
    expect(change(null, 10)).toBeNull();
  });
});
