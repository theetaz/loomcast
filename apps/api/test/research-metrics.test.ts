import { researchSettings, researchTasks, researchVideoSnapshots } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  jobToken,
  type ResearchHarness,
  researchHarness,
  T0,
  tiktokListing,
} from "./research-support";

// The numbers refresh (`research.metrics`) and the Posts tab's numbered pages.

const MINUTE = 60_000;

let testDb: TestDb;

beforeAll(async () => {
  testDb = await createTestDb();
});

afterAll(async () => {
  await testDb.drop();
});

async function listTasks(pageId: string) {
  return testDb.db
    .select()
    .from(researchTasks)
    .where(and(eq(researchTasks.accountId, pageId), eq(researchTasks.kind, "list")));
}

/** A page with its first listing stored: `count` posts, one a day back from T0. */
async function listedPage(h: ResearchHarness, handle: string, count = 5) {
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  if (added === null) throw new Error("no page");
  const [task] = await listTasks(added.page.id);
  if (task === undefined) throw new Error("no listing task");
  await h.research.ingest.listing(
    task.id,
    tiktokListing(count, { handle }),
    jobToken(h.userId, task.jobId),
  );
  await h.research.idle();
  await finish(added.page.id);
  return added.page;
}

/** Ends a page's listings, as their jobs would once `cm` exits. */
async function finish(pageId: string) {
  await testDb.db
    .update(researchTasks)
    .set({ status: "succeeded" })
    .where(eq(researchTasks.accountId, pageId));
}

describe("the numbers refresh", () => {
  it("lists a page's recent posts again once its numbers are older than the cadence", async () => {
    const h = await researchHarness(testDb.db);
    const page = await listedPage(h, "numbers");
    const planned = (await h.research.pages.get(page.id))?.nextRefreshAt;

    expect((await h.research.metrics.sweep({ workspaceId: h.workspaceId })).queued).toBe(0);
    h.clock.advance(61 * MINUTE);
    expect((await h.research.metrics.sweep({ workspaceId: h.workspaceId })).queued).toBe(1);
    // A listing on its way is not queued twice.
    expect((await h.research.metrics.sweep({ workspaceId: h.workspaceId })).queued).toBe(0);

    const task = (await listTasks(page.id)).find((row) => row.purpose === "metrics");
    expect(task).toMatchObject({ args: { scan: 30 }, status: "queued" });
    if (task === undefined) throw new Error("no numbers listing");
    await h.research.ingest.listing(
      task.id,
      tiktokListing(5, { handle: "numbers", views: (n) => 20_000 + n }),
      jobToken(h.userId, task.jobId),
    );
    await h.research.idle();

    // The scheduled refresh keeps its plan; the posts' numbers are fresh, with a snapshot each.
    expect((await h.research.pages.get(page.id))?.nextRefreshAt).toBe(planned);
    const posts = await h.research.posts.page(h.workspaceId, { pageId: page.id });
    expect(posts?.items.every((post) => post.metricsAt === h.clock.now().toISOString())).toBe(true);
    expect(posts?.lastUpdatedAt).toBe(h.clock.now().toISOString());
    const snapshots = await testDb.db.select().from(researchVideoSnapshots);
    expect(snapshots.filter((row) => row.views !== null && row.views > 20_000)).toHaveLength(5);
    // Nothing new was found: the feed stays quiet about it.
    const feed = await h.research.events(h.workspaceId, { groups: ["listings"] });
    expect(feed?.items.map((event) => event.data.purpose)).toEqual(["first"]);
  });

  it("is off at 0 minutes, and stays under its share of the listings cap", async () => {
    const off = await researchHarness(testDb.db);
    await listedPage(off, "off");
    await testDb.db
      .insert(researchSettings)
      .values({ workspaceId: off.workspaceId, metricsRefreshMinutes: 0 });
    off.clock.advance(120 * MINUTE);
    expect((await off.research.metrics.sweep({ workspaceId: off.workspaceId })).queued).toBe(0);

    const capped = await researchHarness(testDb.db);
    await listedPage(capped, "capped.one");
    await listedPage(capped, "capped.two");
    // 80% of 4 is 3 listings, and the two first listings used 2 of them.
    await testDb.db
      .insert(researchSettings)
      .values({ workspaceId: capped.workspaceId, listingsPerDay: 4 });
    capped.clock.advance(120 * MINUTE);
    expect((await capped.research.metrics.sweep({ workspaceId: capped.workspaceId })).queued).toBe(
      1,
    );
  });

  it("reads and changes its settings with the usage", async () => {
    const h = await researchHarness(testDb.db);
    expect((await h.research.usage.get(h.workspaceId))?.metrics).toEqual({
      refreshMinutes: 60,
      windowDays: 30,
    });
    const updated = await h.research.usage.update(
      h.workspaceId,
      { metricsRefreshMinutes: 180, metricsWindowDays: 14 },
      h.actor,
    );
    expect(updated?.metrics).toEqual({ refreshMinutes: 180, windowDays: 14 });
  });
});

describe("posts in numbered pages", () => {
  it("counts every match, pages them by the sort, and answers the last page past the end", async () => {
    const h = await researchHarness(testDb.db);
    const page = await listedPage(h, "paged", 12);
    const first = await h.research.posts.page(h.workspaceId, {
      pageId: page.id,
      sort: "recent",
      pageSize: 5,
    });
    expect(first).toMatchObject({ total: 12, page: 1, pageSize: 5, pageCount: 3 });
    expect(first?.items.map((post) => post.caption)).toEqual([
      "Post 1",
      "Post 2",
      "Post 3",
      "Post 4",
      "Post 5",
    ]);
    const past = await h.research.posts.page(h.workspaceId, {
      pageId: page.id,
      sort: "recent",
      pageSize: 5,
      page: 9,
    });
    expect(past).toMatchObject({ page: 3, total: 12 });
    expect(past?.items.map((post) => post.caption)).toEqual(["Post 11", "Post 12"]);
    const since = await h.research.posts.page(h.workspaceId, {
      since: new Date(T0.getTime() - 3.5 * 24 * 60 * MINUTE).toISOString(),
    });
    expect(since?.total).toBe(3);
    const none = await h.research.posts.page(h.workspaceId, { q: "nothing matches this" });
    expect(none).toMatchObject({ items: [], total: 0, page: 1, pageCount: 1 });
  });
});
