import type { ResearchEvent } from "@loomcast/contracts";
import { researchSettings, researchTasks, users } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { transaction } from "../src/lib/db";
import {
  jobToken,
  type ResearchHarness,
  researchHarness,
  T0,
  tiktokListing,
} from "./research-support";

// The research activity feed: what writes each event, and how the feed is read.

const DAY = 24 * 60 * 60_000;

let testDb: TestDb;

beforeAll(async () => {
  testDb = await createTestDb();
});

afterAll(async () => {
  await testDb.drop();
});

async function tasksOf(pageId: string) {
  return testDb.db.select().from(researchTasks).where(eq(researchTasks.accountId, pageId));
}

async function addPage(h: ResearchHarness, handle: string) {
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  if (added === null) throw new Error("no page");
  return added.page;
}

async function feed(
  h: ResearchHarness,
  query: Parameters<ResearchHarness["research"]["events"]>[1] = {},
) {
  const page = await h.research.events(h.workspaceId, query);
  if (page === null) throw new Error("no workspace");
  return page;
}

const kinds = (events: readonly ResearchEvent[]) => events.map((event) => event.kind);

describe("page events", () => {
  it("records adding, pausing, resuming, the cadence and removing, with who did it", async () => {
    const h = await researchHarness(testDb.db);
    await testDb.db.update(users).set({ name: "Ada" }).where(eq(users.id, h.userId));
    const page = await addPage(h, "mildly.elsewhere");
    expect(page).toMatchObject({
      source: "manual",
      addedBy: { id: h.userId, name: "Ada" },
      avatarUrl: null,
    });
    h.clock.advance(1_000);
    await h.research.pages.update(page.id, { status: "paused" }, h.actor);
    h.clock.advance(1_000);
    await h.research.pages.update(page.id, { status: "active" }, h.actor);
    h.clock.advance(1_000);
    await h.research.pages.update(page.id, { refreshCadence: "daily" }, h.actor);
    h.clock.advance(1_000);
    await h.research.pages.remove(page.id, h.actor);
    await h.research.idle();

    const { items } = await feed(h);
    expect(kinds(items)).toEqual([
      "page_removed",
      "page_cadence_changed",
      "page_resumed",
      "page_paused",
      "page_added",
    ]);
    const [removed, cadence, , , added] = items;
    // The removed page is gone: the event still names it from its own words.
    expect(removed?.page).toEqual({
      id: null,
      platform: "tiktok",
      handle: "mildly.elsewhere",
      displayName: null,
      avatarUrl: null,
    });
    expect(removed?.data).toMatchObject({ posts: 0 });
    expect(cadence?.data).toMatchObject({ from: "weekly", to: "daily" });
    expect(added).toMatchObject({
      actor: { id: h.userId, name: "Ada" },
      data: { source: "manual", handle: "mildly.elsewhere" },
    });
  });

  it("publishes each event once it is stored", async () => {
    const h = await researchHarness(testDb.db);
    const seen: ResearchEvent[] = [];
    const stop = h.bus.subscribe("research.event.created", (event) => {
      seen.push(event.payload.event);
    });
    await addPage(h, "published.page");
    await h.research.idle();
    stop();
    expect(seen.map((event) => event.kind)).toEqual(["page_added"]);
    expect(seen[0]?.page?.handle).toBe("published.page");
  });
});

describe("listing events", () => {
  it("records a listing with its counts and each new breakout once", async () => {
    const h = await researchHarness(testDb.db);
    const page = await addPage(h, "breakouts");
    const [task] = await tasksOf(page.id);
    if (task === undefined) throw new Error("no listing task");
    const listing = tiktokListing(10, {
      handle: "breakouts",
      views: (n) => (n <= 2 ? 200_000 : 10_000),
      // Post 2 went up 45 days ago: too old to be news.
      postedAt: (n) => new Date(T0.getTime() - (n === 2 ? 45 : n) * DAY).toISOString(),
    });
    await h.research.ingest.listing(task.id, listing, jobToken(h.userId, task.jobId));
    await h.research.idle();

    const { items } = await feed(h, { groups: ["listings", "breakouts"] });
    expect(kinds(items).sort()).toEqual(["breakout_detected", "listing_done"]);
    const done = items.find((event) => event.kind === "listing_done");
    expect(done).toMatchObject({
      taskId: task.id,
      data: { listedBy: "agent", purpose: "first", created: 10, updated: 0, breakouts: 1 },
    });
    const breakout = items.find((event) => event.kind === "breakout_detected");
    expect(breakout?.post).toMatchObject({ views: 200_000, caption: "Post 1" });
    expect(breakout?.data).toMatchObject({ handle: "breakouts", views: 200_000 });
    expect(Number(breakout?.data.outlierScore)).toBeGreaterThanOrEqual(3);
  });

  it("records a failed listing with its reason", async () => {
    const h = await researchHarness(testDb.db);
    const page = await addPage(h, "will.fail");
    const [task] = await tasksOf(page.id);
    if (task === undefined) throw new Error("no listing task");
    await transaction(testDb.db, async (tx) => {
      const ended = await h.research.tasks.update(tx, task, {
        status: "failed",
        error: { code: "profile_private", message: "The profile is private.", retryable: false },
        finishedAt: T0,
      });
      await h.research.tasks.onEnded?.(tx, ended);
    });
    await h.research.idle();
    const { items } = await feed(h, { groups: ["listings"] });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "listing_failed",
      page: { id: page.id, handle: "will.fail" },
      data: {
        listedBy: "agent",
        reason: { code: "profile_private", message: "The profile is private." },
      },
    });
  });

  it("records a cap reached once a day", async () => {
    const h = await researchHarness(testDb.db);
    await testDb.db
      .insert(researchSettings)
      .values({ workspaceId: h.workspaceId, listingsPerDay: 1 });
    await addPage(h, "first.page");
    await addPage(h, "second.page");
    await addPage(h, "third.page");
    await h.research.idle();
    const { items } = await feed(h, { groups: ["budgets"] });
    expect(items).toHaveLength(1);
    expect(items[0]?.data).toMatchObject({ budget: "listings", cap: 1 });
  });
});

describe("extraction events", () => {
  it("records extractions asked for", async () => {
    const h = await researchHarness(testDb.db);
    const page = await addPage(h, "extracts");
    const [task] = await tasksOf(page.id);
    if (task === undefined) throw new Error("no listing task");
    await h.research.ingest.listing(
      task.id,
      tiktokListing(3, { handle: "extracts" }),
      jobToken(h.userId, task.jobId),
    );
    const posts = await h.research.posts.list(h.workspaceId, { pageId: page.id });
    await h.research.posts.extract(
      { videoIds: (posts?.items ?? []).map((post) => post.id), depth: "quick" },
      h.actor,
    );
    await h.research.idle();
    const { items } = await feed(h, { groups: ["extractions"] });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "extraction_queued",
      page: { id: page.id },
      data: { posts: 3, depth: "quick" },
    });
  });
});

describe("reading the feed", () => {
  it("pages newest first, and filters by page", async () => {
    const h = await researchHarness(testDb.db);
    const one = await addPage(h, "page.one");
    h.clock.advance(1_000);
    await addPage(h, "page.two");
    h.clock.advance(1_000);
    await h.research.pages.update(one.id, { status: "paused" }, h.actor);
    await h.research.idle();

    const first = await feed(h, { limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const rest = await feed(h, { limit: 2, cursor: first.nextCursor ?? undefined });
    expect([...first.items, ...rest.items].map((event) => event.id)).toHaveLength(3);
    expect(rest.nextCursor).toBeNull();

    const ofOne = await feed(h, { pageId: one.id });
    expect(kinds(ofOne.items)).toEqual(["page_paused", "page_added"]);
    expect((await feed(h, { pageId: "not-an-id" })).items).toEqual([]);
    expect(await h.research.events("8f7e6d5c-4b3a-4291-8f7e-6d5c4b3a2918", {})).toBeNull();
  });
});
