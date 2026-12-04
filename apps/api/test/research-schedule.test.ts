import { researchAccounts, workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CadencePost, pageRates, scheduleCells } from "../src/modules/research/schedule";
import { nextLocalMidnight } from "../src/modules/research/time";
import { type ResearchHarness, researchHarness, tiktokListing } from "./research-support";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const NOW = new Date("2026-12-04T12:00:00.000Z");

function post(postedAt: string | null, overrides: Partial<CadencePost> = {}): CadencePost {
  return {
    postedAt: postedAt === null ? null : new Date(postedAt),
    postedAtApprox: false,
    views: 1_000,
    likes: 50,
    comments: 5,
    shares: 5,
    outlierScore: 1,
    ...overrides,
  };
}

describe("the weekday by hour cells", () => {
  it("files posts by the workspace's local clock across a DST change", () => {
    // 09:00 in London on the Saturday before the clocks go forward (UTC) and after (BST).
    const { cells, hasTimes } = scheduleCells(
      [
        post("2026-03-28T09:00:00.000Z", { outlierScore: 4 }),
        post("2026-04-04T08:00:00.000Z", { outlierScore: 2 }),
        post("2026-04-07T17:30:00.000Z"),
      ],
      "Europe/London",
    );
    expect(hasTimes).toBe(true);
    expect(cells).toHaveLength(7);
    expect(cells.every((row) => row.length === 24)).toBe(true);
    expect(cells[5]?.[9]).toEqual({ posts: 2, medianOutlier: 3 });
    // Tuesday 18:30 BST.
    expect(cells[1]?.[18]).toEqual({ posts: 1, medianOutlier: 1 });
    const total = cells.flat().reduce((sum, cell) => sum + cell.posts, 0);
    expect(total).toBe(3);
  });

  it("has no times when every date is missing or approximate", () => {
    const { cells, hasTimes } = scheduleCells(
      [post(null), post("2026-11-01T00:00:00.000Z", { postedAtApprox: true })],
      "UTC",
    );
    expect(hasTimes).toBe(false);
    expect(cells.flat().every((cell) => cell.posts === 0 && cell.medianOutlier === null)).toBe(
      true,
    );
  });
});

describe("a page's cadence and rates", () => {
  it("measures posts a week over the span the listing covers, the typical gap and breakouts", () => {
    // Twelve posts, one every two days, the newest a day ago: the 12 newest posts of a page.
    const posts = Array.from({ length: 12 }, (_, i) =>
      post(new Date(NOW.getTime() - (1 + 2 * i) * DAY).toISOString(), {
        outlierScore: i < 3 ? 4 : 1,
      }),
    );
    expect(pageRates(posts, 10_000, NOW)).toEqual({
      postsPerWeek: 3.65,
      typicalGapHours: 48,
      breakoutRate: 0.25,
      engagementRate: 0.06,
    });
  });

  it("uses followers for engagement without views, and nothing without dates", () => {
    const noViews = [
      post("2026-12-01T00:00:00.000Z", { views: null, likes: 90, comments: 10, shares: 0 }),
    ];
    expect(pageRates(noViews, 1_000, NOW).engagementRate).toBe(0.1);
    expect(pageRates([post(null, { outlierScore: null })], null, NOW)).toEqual({
      postsPerWeek: null,
      typicalGapHours: null,
      breakoutRate: null,
      engagementRate: 0.06,
    });
  });

  it("finds the next local midnight on the day the clocks change", () => {
    // 29 March 2026: London moves from GMT to BST at 01:00 UTC.
    expect(
      nextLocalMidnight(new Date("2026-03-28T12:00:00.000Z"), "Europe/London").toISOString(),
    ).toBe("2026-03-29T00:00:00.000Z");
    // Half past midnight GMT on the day itself: the day is 23 hours long.
    expect(
      nextLocalMidnight(new Date("2026-03-29T00:30:00.000Z"), "Europe/London").toISOString(),
    ).toBe("2026-03-29T23:00:00.000Z");
    expect(
      nextLocalMidnight(new Date("2026-03-29T12:00:00.000Z"), "Europe/London").toISOString(),
    ).toBe("2026-03-29T23:00:00.000Z");
    expect(
      nextLocalMidnight(new Date("2026-12-04T20:00:00.000Z"), "Asia/Colombo").toISOString(),
    ).toBe("2026-12-05T18:30:00.000Z");
  });
});

describe("the schedule of a stored page", () => {
  let testDb: TestDb;
  let h: ResearchHarness;

  beforeAll(async () => {
    testDb = await createTestDb();
    h = await researchHarness(testDb.db);
    await testDb.db
      .update(workspaces)
      .set({ timeZone: "Asia/Colombo" })
      .where(eq(workspaces.id, h.workspaceId));
  });

  afterAll(async () => {
    await testDb.drop();
  });

  it("stores the rates with each listing and serves the cells in the workspace's zone", async () => {
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "@cadence", platform: "tiktok" },
      h.actor,
    );
    const pageId = added?.page.id ?? "";
    await h.research.listings.store(
      pageId,
      tiktokListing(4, {
        handle: "cadence",
        from: 10,
        // 18:00 in Colombo (12:30 UTC), one a day.
        postedAt: (n) =>
          new Date(Date.parse("2026-12-03T12:30:00.000Z") - (n - 10) * DAY).toISOString(),
        views: (n) => (n === 10 ? 50_000 : 10_000),
      }),
      { source: "agent" },
    );
    const [page] = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, pageId));
    expect(page).toMatchObject({ postsPerWeek: 4, breakoutRate: 0.25 });

    const schedule = await h.research.pages.schedule(pageId);
    expect(schedule).toMatchObject({
      timeZone: "Asia/Colombo",
      hasTimes: true,
      postsPerWeek: 4,
      typicalGapHours: 24,
      breakoutRate: 0.25,
    });
    const hours = schedule?.cells.map((row) => row[18]?.posts ?? 0);
    expect(hours?.reduce((sum, n) => sum + n, 0)).toBe(4);
  });
});
