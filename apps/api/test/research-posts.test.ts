import type { CursorPage, ResearchPost } from "@loomcast/contracts";
import { researchVideos } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createResearchCore } from "../src/modules/research/core";
import { researchHarness, tiktokListing } from "./research-support";
import { createTestApp, insertUser, insertWorkspace, login, send, type TestApp } from "./support";

let testDb: TestDb;
let app: TestApp;
let cookie: string;
let workspaceId: string;

beforeAll(async () => {
  testDb = await createTestDb();
  app = createTestApp(testDb.db);
  const user = await insertUser(testDb.db);
  ({ cookie } = await login(app.app, user.email));
  workspaceId = await insertWorkspace(testDb.db, { createdBy: user.id });
  const h = await researchHarness(testDb.db);
  const research = createResearchCore({ ...h.deps });
  const actor = { kind: "user" as const, userId: user.id };
  const added = await research.pages.add(
    workspaceId,
    { input: "@lengths", platform: "tiktok" },
    actor,
  );
  const pageId = added?.page.id ?? "";
  // Six posts: lengths 10, 20, 45, 90, 300 s and one image; views make 9x and 4x breakouts.
  const listing = tiktokListing(6, {
    handle: "lengths",
    views: (n) => (n === 1 ? 90_000 : n === 2 ? 40_000 : 10_000),
  });
  const lengths = [10, 20, 45, 90, 300, null];
  listing.listed = listing.listed.map((post, i) => ({
    ...post,
    durationS: lengths[i] ?? null,
    kind: i === 5 ? ("image" as const) : ("video" as const),
    caption: i === 2 ? "How a tunnel boring machine works" : `Post ${i}`,
  }));
  await research.listings.store(pageId, listing, { source: "agent" });
  const rows = await testDb.db
    .select()
    .from(researchVideos)
    .where(eq(researchVideos.accountId, pageId));
  expect(rows).toHaveLength(6);
});

afterAll(async () => {
  await testDb.drop();
});

async function list(query: string) {
  const response = await send(
    app.app,
    "GET",
    `/api/workspaces/${workspaceId}/research/posts?${query}`,
    { cookie },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as CursorPage<ResearchPost>;
}

describe("listing research posts", () => {
  it("filters by length bucket, one or several", async () => {
    expect((await list("length=30_60s")).items.map((post) => post.durationS)).toEqual([45]);
    const several = await list("length=under_15s,over_180s&sort=views");
    expect(several.items.map((post) => post.durationS).sort()).toEqual([10, 300]);
    expect(
      (
        await send(app.app, "GET", `/api/workspaces/${workspaceId}/research/posts?length=long`, {
          cookie,
        })
      ).status,
    ).toBe(400);
  });

  it("filters by format and breakouts, sorted by outlier", async () => {
    expect((await list("kind=image")).items.map((post) => post.kind)).toEqual(["image"]);
    const breakouts = await list("minOutlier=3");
    expect(breakouts.items.map((post) => post.outlierScore)).toEqual([9, 4]);
  });

  it("searches captions and pages with a cursor", async () => {
    expect((await list("q=tunnel%20machine")).items.map((post) => post.durationS)).toEqual([45]);
    const first = await list("limit=4&sort=recent");
    expect(first.items).toHaveLength(4);
    const rest = await list(`limit=4&sort=recent&cursor=${first.nextCursor}`);
    expect(rest.items).toHaveLength(2);
    expect(rest.nextCursor).toBeNull();
    const ids = new Set([...first.items, ...rest.items].map((post) => post.id));
    expect(ids.size).toBe(6);
    expect((await list("extracted=false")).items).toHaveLength(6);
  });
});
