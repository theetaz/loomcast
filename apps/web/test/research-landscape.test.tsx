import type { ResearchLandscapePoint, ResearchWeekChange } from "@loomcast/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { weekChangeText } from "@/features/research/landscape/StudyFirst";
import { mapLayout, niceCeil, WIDE_BOX } from "@/features/research/landscape/scatter";
import { currentPath, renderApp } from "./support/render";
import { researchBase, researchSetup } from "./support/research";

const NOW = "2026-12-04T12:00:00.000Z";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

function point(
  id: string,
  overrides: Partial<ResearchLandscapePoint> = {},
): ResearchLandscapePoint {
  return {
    page: {
      id,
      platform: "tiktok",
      handle: id,
      displayName: null,
      avatarUrl: null,
      profileUrl: `https://www.tiktok.com/@${id}`,
      followers: null,
      medianViews: null,
      status: "active",
      listLimits: [],
    },
    relevance: 0.5,
    medianViews: 100_000,
    followers: 10_000,
    breakoutRate: 0.1,
    postsPerWeek: 2,
    lastBreakoutAt: null,
    ...overrides,
  };
}

describe("the map's geometry", () => {
  it("places pages by relevance and log views, sizes them by followers", () => {
    const now = Date.parse(NOW);
    const layout = mapLayout(
      [
        point("a", { relevance: 0, medianViews: 10_000, followers: 40_000 }),
        point("b", { relevance: 1, medianViews: 1_000_000, followers: 10_000 }),
        point("c", { relevance: 0.5, medianViews: 100_000, followers: null }),
        point("d", { relevance: null }),
        point("e", { lastBreakoutAt: new Date(now - 2 * 86_400_000).toISOString() }),
      ],
      "median_views",
      WIDE_BOX,
      now,
    );
    const at = (id: string) => layout.points.find((entry) => entry.point.page.id === id);
    // x: 56 at relevance 0, 780 at 1. y: 10K at the bottom (392), 1M at the top (16).
    expect(at("a")).toMatchObject({ x: 56, y: 392, r: 26 });
    expect(at("b")).toMatchObject({ x: 780, y: 16 });
    expect(at("b")?.r).toBeCloseTo(5 + 21 * 0.5);
    expect(at("c")).toMatchObject({ x: 418, y: 204, r: 5 });
    expect(at("e")?.ring).toBe(true);
    expect(at("a")?.ring).toBe(false);
    expect(layout.unplaced.map((entry) => entry.page.id)).toEqual(["d"]);
    // Bigger bubbles first, so small ones are drawn on top.
    expect(layout.points[0]?.point.page.id).toBe("a");
    expect(layout.yTicks.map((tick) => tick.label)).toEqual(["10K", "100K", "1M"]);
    expect(layout.midX).toBe(418);
  });

  it("uses a linear axis from 0 for breakout rate and posts a week", () => {
    const layout = mapLayout(
      [point("a", { breakoutRate: 0.23 }), point("b", { breakoutRate: 0.05 })],
      "breakout_rate",
      WIDE_BOX,
      Date.parse(NOW),
    );
    expect(layout.yTicks.map((tick) => tick.label)).toEqual(["0%", "6%", "13%", "19%", "25%"]);
    expect(niceCeil(4.2)).toBe(5);
    expect(niceCeil(21)).toBe(25);
    expect(niceCeil(0.23)).toBe(0.25);
  });
});

describe("landscape", () => {
  it("maps tracked pages with a legend, a table and a ring for recent breakouts", async () => {
    const { db, seed } = researchSetup();
    renderApp(`${researchBase}/landscape`, db);

    const map = await screen.findByRole("figure", {
      name: "Pages by relevance to the niche and median views",
    });
    const tiktok = within(map).getByRole("link", { name: /^@mildly\.elsewhere \(TikTok\)/ });
    expect(tiktok).toHaveAccessibleName(
      "@mildly.elsewhere (TikTok): Relevance 91 · median views 17K · 412K followers · in today's ideas",
    );
    expect(tiktok).toHaveAttribute("data-ring");
    // Pages without relevance or views are not drawn; archived and suggested pages never are.
    const drawn = within(map)
      .getAllByRole("link")
      .map((link) => link.getAttribute("data-page-id"));
    expect(drawn).not.toContain(seed.pages.facebookManual.id);
    expect(drawn).not.toContain(seed.pages.archived.id);
    expect(drawn).not.toContain(seed.pages.suggested.id);
    expect(screen.getByText(/pages aren't on the map yet/)).toBeVisible();

    const legend = screen.getByRole("list", { name: "Legend" });
    expect(
      within(legend)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Instagram",
      "TikTok",
      "YouTube",
      "Facebook",
      "Threads",
      "X",
      "Ring: breakout in the last 14 days",
      "In today's ideas",
      "Size: followers",
    ]);

    // The table fallback: every tracked page, most relevant first, visible under `md`.
    const table = screen.getByRole("table", { name: "Pages on the map" });
    expect(table.closest("[data-slot='map-table']")).toHaveClass("md:sr-only");
    const first = within(table).getAllByRole("row")[1] as HTMLElement;
    expect(within(first).getByRole("link", { name: "@mildly.elsewhere" })).toBeVisible();
    expect(
      within(first)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["@mildly.elsewhereTikTok", "91", "17K", "412K"]);
  });

  it("switches the axis up the map", async () => {
    const { db } = researchSetup();
    const { user } = renderApp(`${researchBase}/landscape`, db);
    await screen.findByRole("figure", { name: /median views/ });

    await user.click(screen.getByRole("radio", { name: "Breakout rate" }));
    const map = screen.getByRole("figure", {
      name: "Pages by relevance to the niche and breakout rate",
    });
    expect(within(map).getByRole("link", { name: /^@mildly\.elsewhere/ })).toHaveAccessibleName(
      "@mildly.elsewhere (TikTok): Relevance 91 · breakout rate 23% · 412K followers · in today's ideas",
    );
    expect(screen.getByRole("columnheader", { name: "Breakout rate" })).toBeVisible();
  });

  it("shows a page's card on focus and opens the page with Enter", async () => {
    const { db, seed } = researchSetup();
    const { router } = renderApp(`${researchBase}/landscape`, db);
    const map = await screen.findByRole("figure", { name: /median views/ });
    const bubble = within(map).getByRole("link", { name: /^@animagraffs/ });

    fireEvent.focus(bubble);
    expect(await screen.findByText("Press Enter or click to open.")).toBeInTheDocument();
    fireEvent.keyDown(bubble, { key: "Enter" });
    await waitFor(() =>
      expect(currentPath(router)).toBe(`${researchBase}/pages/${seed.pages.youtube.id}`),
    );
  });

  it("lists today's ideas and what moved this week, and rings the ideas' pages", async () => {
    const { db, seed } = researchSetup();
    renderApp(`${researchBase}/landscape`, db);

    const ideas = await screen.findByRole("list", { name: "Today's ideas" });
    const rows = within(ideas).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getByRole("link").textContent)).toEqual([
      "How a car engine works",
      "How a nuclear power plant makes electricity",
      "What happens if an elevator cable snaps",
    ]);
    expect(rows[0]).toHaveTextContent("Proven + trending");
    expect(within(rows[0] as HTMLElement).getByRole("link")).toHaveAttribute("href", researchBase);

    // The pages behind today's proven ideas are ringed on the map.
    const map = await screen.findByRole("figure", {
      name: "Pages by relevance to the niche and median views",
    });
    const ringed = within(map)
      .getAllByRole("link")
      .filter((link) => link.hasAttribute("data-in-ideas"));
    expect(ringed.length).toBeGreaterThan(0);
    expect(screen.getByText("In today's ideas")).toBeVisible();

    const week = screen.getByRole("list", { name: "This week" });
    expect(
      within(week)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "New breakout on @mildly.elsewhere: 47× its median",
      "@animagraffs +90K followers in 7 days",
      "@interestingengineering went from 14 to 21 posts a week",
    ]);
    expect(
      weekChangeText({
        ...(seed.landscape.thisWeek[1] as ResearchWeekChange),
        before: 10,
        after: 4,
      }),
    ).toBe("@animagraffs −6 followers in 7 days");
  });

  it("keeps the two columns level", async () => {
    const { db } = researchSetup();
    renderApp(`${researchBase}/landscape`, db);
    await screen.findByRole("list", { name: "Today's ideas" });
    const grid = document.querySelector("[data-slot='landscape-grid']");
    expect(grid).toHaveClass("items-stretch", "lg:grid-cols-[minmax(0,1fr)_22rem]");
    const study = screen.getByRole("region", { name: "Today's ideas" });
    expect(study).toHaveClass("h-full", "lg:absolute", "lg:inset-0");
    expect(screen.getByRole("region", { name: "Landscape" })).toHaveClass("h-full");
    expect(document.querySelector("[data-slot='landscape-map']")).toHaveClass(
      "aspect-[4/3]",
      "md:aspect-[800/440]",
    );
  });

  it("starts an empty workspace with its niche and its first page", async () => {
    const { db } = researchSetup({ empty: true });
    renderApp(`${researchBase}/landscape`, db);
    expect(await screen.findByRole("region", { name: "Start with your niche" })).toBeVisible();
    expect(screen.getByText("Add your first page")).toBeVisible();
  });
});
