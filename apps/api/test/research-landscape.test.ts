import { researchAccountSnapshots, researchAccounts, researchVideos } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq, gte } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { studyScore } from "../src/modules/research/landscape";
import { type ResearchHarness, researchHarness, T0, tiktokListing } from "./research-support";

const DAY = 24 * 60 * 60_000;

let testDb: TestDb;
let h: ResearchHarness;

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
});

afterAll(async () => {
  await testDb.drop();
});

/** A listed TikTok page with the given relevance. */
async function page(handle: string, relevance: number, listing = tiktokListing(10, { handle })) {
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  const pageId = added?.page.id ?? "";
  await h.research.listings.store(pageId, listing, { source: "agent" });
  await testDb.db
    .update(researchAccounts)
    .set({ relevance })
    .where(eq(researchAccounts.id, pageId));
  return pageId;
}

describe("the research landscape", () => {
  it("maps followed pages, ranks what to study first and lists this week's changes", async () => {
    // Six posts this week (one a breakout) after one every 20 days: far above its usual cadence.
    const close = await page(
      "close.page",
      0.8,
      tiktokListing(10, {
        handle: "close.page",
        from: 1,
        views: (n) => (n === 2 ? 200_000 : 10_000),
        postedAt: (n) =>
          new Date(T0.getTime() - (n <= 6 ? n * 0.4 : (n - 6) * 20) * DAY).toISOString(),
      }),
    );
    await page("far.page", 0.2, tiktokListing(3, { handle: "far.page", from: 50 }));
    const paused = await page(
      "paused.page",
      0.5,
      tiktokListing(1, { handle: "paused.page", from: 90 }),
    );
    await h.research.pages.update(paused, { status: "paused" }, h.actor);
    // A suggestion is not on the map.
    await testDb.db.insert(researchAccounts).values({
      workspaceId: h.workspaceId,
      platform: "tiktok",
      handle: "suggested.page",
      source: "discovered",
      status: "suggested",
      relevance: 1,
    });
    // A week ago close.page had a third of its followers.
    await testDb.db.insert(researchAccountSnapshots).values({
      accountId: close,
      capturedOn: new Date(T0.getTime() - 8 * DAY).toISOString().slice(0, 10),
      followers: 140_000,
      source: "agent",
    });

    const landscape = await h.research.landscape(h.workspaceId);
    expect(landscape?.niche.workspaceId).toBe(h.workspaceId);
    expect(landscape?.points.map((point) => point.page.handle).sort()).toEqual([
      "close.page",
      "far.page",
      "paused.page",
    ]);
    expect(landscape?.studyFirst.map((entry) => entry.page.handle)).toEqual([
      "close.page",
      "paused.page",
      "far.page",
    ]);
    const [first] = landscape?.studyFirst ?? [];
    expect(first?.score).toBe(studyScore({ relevance: 0.8, medianViews: 10_000 }));
    const [breakout] = await testDb.db
      .select()
      .from(researchVideos)
      .where(and(eq(researchVideos.accountId, close), gte(researchVideos.outlierScore, 3)));
    expect(first?.lastBreakout?.id).toBe(breakout?.id);

    const kinds = (landscape?.thisWeek ?? []).map(
      (change) => `${change.kind} ${change.page.handle}`,
    );
    expect(kinds).toEqual(
      expect.arrayContaining(["breakout close.page", "followers close.page", "cadence close.page"]),
    );
    const followers = landscape?.thisWeek.find((change) => change.kind === "followers");
    expect(followers).toMatchObject({ before: 140_000, after: 412_000 });
    expect(await h.research.landscape("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});
