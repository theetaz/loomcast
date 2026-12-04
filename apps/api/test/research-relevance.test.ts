import { researchAccounts } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shareOverlap } from "../src/modules/research/relevance";
import { insertItems, type PipelineHarness } from "./pipeline-support";
import { type ResearchHarness, researchHarness, tiktokListing } from "./research-support";

let testDb: TestDb;
let h: ResearchHarness;

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
  // The workspace publishes reels.
  await insertItems({ db: testDb.db } as PipelineHarness, [
    { workspaceId: h.workspaceId },
    { workspaceId: h.workspaceId },
  ]);
});

afterAll(async () => {
  await testDb.drop();
});

async function pageWith(handle: string, bio: string, from: number) {
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  const pageId = added?.page.id ?? "";
  const listing = tiktokListing(4, { handle, from, profile: { bio } });
  listing.listed = listing.listed.map((post, i) => ({
    ...post,
    kind: i < 3 ? ("video" as const) : ("image" as const),
    caption: i === 0 ? "A cutaway of a jet engine" : "Weekend vlog",
  }));
  await h.research.listings.store(pageId, listing, { source: "agent" });
  return pageId;
}

async function stored(pageId: string) {
  const [row] = await testDb.db
    .select()
    .from(researchAccounts)
    .where(eq(researchAccounts.id, pageId));
  return row;
}

describe("a page's relevance to the niche", () => {
  it("overlaps format shares", () => {
    expect(
      shareOverlap(
        new Map([
          ["reel", 0.5],
          ["image", 0.5],
        ]),
        new Map([["reel", 1]]),
      ),
    ).toBe(0.5);
    expect(shareOverlap(new Map(), new Map([["reel", 1]]))).toBe(null);
  });

  it("scores keywords and formats, re-weighting the parts it cannot know yet", async () => {
    await h.research.niche.put(
      h.workspaceId,
      {
        statement: "How machines work",
        keywords: ["jet engines", "cutaway", "submarines", "tunnel"],
        topics: ["engines"],
        audience: null,
        exclusions: [],
      },
      h.actor,
    );
    const close = await pageWith(
      "close.match",
      "Engineering explained, one tunnel at a time",
      1_000,
    );
    const far = await pageWith("far.match", "Lifestyle and travel", 2_000);
    expect(await h.research.recompute(h.workspaceId)).toBe(2);

    const near = await stored(close);
    // Three of four keywords (stemmed: "jet engines" matches "jet engine"); videos are 0.75 of
    // the page's posts and all of ours (reels). Topics are unknown, so their weight goes to
    // keywords: (0.6 × 0.75 + 0.2 × 0.75) / 0.8.
    expect(near?.relevanceParts).toEqual({
      topics: null,
      keywords: 0.75,
      formats: 0.75,
      judged: null,
      reason: null,
    });
    expect(near?.relevance).toBe(0.75);
    const away = await stored(far);
    // Only the caption both pages share: "jet engines" and "cutaway".
    expect(away?.relevanceParts?.keywords).toBe(0.5);
    expect(away?.relevance).toBeLessThan(near?.relevance ?? 0);
  });

  it("keeps a judged value the owner pinned", async () => {
    const pageId = await pageWith("pinned.match", "Nothing in common", 3_000);
    await h.research.pages.update(pageId, { judged: 0.9 }, h.actor);
    await h.research.recompute(h.workspaceId);
    const page = await stored(pageId);
    expect(page).toMatchObject({ relevancePinned: true });
    expect(page?.relevanceParts).toMatchObject({ judged: 0.9, reason: "Set by hand." });
    // (0.6 × 0.5 + 0.2 × 0.75 + 0.2 × 0.9) / 1.
    expect(page?.relevance).toBe(0.63);
  });

  it("is unknown before the niche names any keyword and before any post", async () => {
    const other = await researchHarness(testDb.db);
    const added = await other.research.pages.add(
      other.workspaceId,
      { input: "@lonely", platform: "x" },
      other.actor,
    );
    await other.research.recompute(other.workspaceId);
    const page = await stored(added?.page.id ?? "");
    expect(page).toMatchObject({ relevance: null });
  });
});
