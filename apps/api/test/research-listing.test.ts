import {
  researchAccountSnapshots,
  researchAccounts,
  researchVideoSnapshots,
  researchVideos,
} from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type ResearchHarness, researchHarness, tiktokListing } from "./research-support";

let testDb: TestDb;
let h: ResearchHarness;

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
});

afterAll(async () => {
  await testDb.drop();
});

async function newPage(handle: string) {
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  if (added === null) throw new Error("no page");
  return added.page;
}

async function posts(pageId: string) {
  return testDb.db
    .select()
    .from(researchVideos)
    .where(eq(researchVideos.accountId, pageId))
    .orderBy(asc(researchVideos.externalId));
}

describe("storing a profile listing", () => {
  it("writes the account, its posts and one account snapshot", async () => {
    const page = await newPage("listing.one");
    const listing = tiktokListing(3, {
      handle: "listing.one",
      views: (n) => n * 1_000,
      profile: { limits: ["About 30 newest posts"], verified: true },
    });
    const stored = await h.research.listings.store(page.id, listing, {
      source: "agent",
      deviceId: null,
    });
    expect(stored).toMatchObject({ created: 3, updated: 0, snapshots: 3 });

    const [account] = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, page.id));
    expect(account).toMatchObject({
      displayName: "mildly elsewhere",
      bio: "How a hole becomes a…",
      verified: true,
      followers: 412_000,
      following: 80,
      postsCount: 214,
      externalId: "6800000000000000000",
      listSource: "agent",
      listStrategy: "native",
      listLimits: ["About 30 newest posts"],
      listError: null,
      medianViews: 2_000,
      medianLikes: 1_000,
      lastListedAt: h.clock.now(),
    });
    const week = 7 * 24 * 60 * 60_000;
    const gap = (account?.nextRefreshAt?.getTime() ?? 0) - h.clock.now().getTime();
    expect(gap).toBeGreaterThanOrEqual(week * 0.8);
    expect(gap).toBeLessThanOrEqual(week * 1.2);

    const rows = await posts(page.id);
    expect(rows.map((row) => [row.externalId, row.views, row.outlierScore])).toEqual([
      ["7300000000000000001", 1_000, 0.5],
      ["7300000000000000002", 2_000, 1],
      ["7300000000000000003", 3_000, 1.5],
    ]);
    expect(rows[0]).toMatchObject({
      kind: "video",
      width: 1080,
      height: 1920,
      saves: 3,
      isRepost: false,
      postedAtApprox: false,
      source: "agent",
      extractStatus: "none",
      availability: "ok",
    });
    const snapshots = await testDb.db
      .select()
      .from(researchAccountSnapshots)
      .where(eq(researchAccountSnapshots.accountId, page.id));
    expect(snapshots).toEqual([
      expect.objectContaining({ capturedOn: "2026-12-04", followers: 412_000, medianViews: 2_000 }),
    ]);
  });

  it("upserts by platform id, snapshots only changes, one account snapshot a day", async () => {
    const page = await newPage("listing.two");
    await h.research.listings.store(
      page.id,
      tiktokListing(2, { handle: "listing.two", from: 200 }),
      {
        source: "agent",
      },
    );
    // The same counts again, a few hours later: no post snapshot, still one account snapshot.
    h.clock.advance(3 * 60 * 60_000);
    const same = await h.research.listings.store(
      page.id,
      tiktokListing(2, { handle: "listing.two", from: 200, profile: { followers: 413_000 } }),
      { source: "agent" },
    );
    expect(same).toMatchObject({ created: 0, updated: 2, snapshots: 0 });
    // A shorter listing with one changed count: nothing deleted, one post snapshot.
    h.clock.advance(24 * 60 * 60_000);
    const shorter = await h.research.listings.store(
      page.id,
      tiktokListing(1, { handle: "listing.two", from: 200, views: () => 25_000 }),
      { source: "agent" },
    );
    expect(shorter).toMatchObject({ created: 0, updated: 1, snapshots: 1 });
    const rows = await posts(page.id);
    expect(rows).toHaveLength(2);
    const videoSnapshots = await testDb.db
      .select()
      .from(researchVideoSnapshots)
      .where(eq(researchVideoSnapshots.videoId, rows[0]?.id ?? ""));
    expect(videoSnapshots.map((row) => row.views)).toEqual([10_000, 25_000]);
    const accountSnapshots = await testDb.db
      .select()
      .from(researchAccountSnapshots)
      .where(eq(researchAccountSnapshots.accountId, page.id))
      .orderBy(asc(researchAccountSnapshots.capturedOn));
    expect(accountSnapshots.map((row) => [row.capturedOn, row.followers])).toEqual([
      ["2026-12-04", 413_000],
      ["2026-12-05", 412_000],
    ]);
    // Medians and outliers follow the new counts.
    expect(rows.map((row) => row.outlierScore)).toEqual([1.43, 0.57]);
  });

  it("marks images and text posts as never extracted, and keeps unknown counts", async () => {
    const page = await newPage("listing.three");
    const listing = tiktokListing(2, { handle: "listing.three", from: 300 });
    const [first, second] = listing.listed;
    if (first === undefined || second === undefined) throw new Error("no posts");
    listing.listed = [{ ...first, kind: "image" }, second];
    await h.research.listings.store(page.id, listing, { source: "agent" });
    // A source without views (X) keeps the views stored before.
    await h.research.listings.store(
      page.id,
      { ...listing, listed: [{ ...second, views: null }] },
      { source: "agent" },
    );
    const rows = await posts(page.id);
    expect(rows.map((row) => [row.kind, row.extractStatus, row.views])).toEqual([
      ["image", "skipped", 10_000],
      ["video", "none", 10_000],
    ]);
  });

  it("refuses a listing over 200 posts, or of another platform", async () => {
    const page = await newPage("listing.four");
    await expect(
      h.research.listings.store(page.id, tiktokListing(201, { handle: "listing.four" }), {
        source: "agent",
      }),
    ).rejects.toMatchObject({ status: 400, code: "validation_failed" });
    const instagram = tiktokListing(1, { profile: { platform: "instagram" } });
    await expect(
      h.research.listings.store(page.id, instagram, { source: "agent" }),
    ).rejects.toMatchObject({ status: 409, details: { reason: "wrong_page" } });
    expect(await posts(page.id)).toEqual([]);
  });

  it("serves the history: snapshots and posts per week", async () => {
    const page = await newPage("listing.five");
    await h.research.listings.store(
      page.id,
      tiktokListing(3, {
        handle: "listing.five",
        from: 500,
        postedAt: (n) => new Date(h.clock.now().getTime() - (n - 499) * 60 * 60_000).toISOString(),
      }),
      { source: "agent" },
    );
    const history = await h.research.pages.history(page.id);
    expect(history).toMatchObject({
      pageId: page.id,
      startsOn: h.clock.now().toISOString().slice(0, 10),
      snapshots: [expect.objectContaining({ followers: 412_000, source: "agent" })],
    });
    expect(history?.weeks.reduce((sum, week) => sum + week.posts, 0)).toBe(3);
  });
});
