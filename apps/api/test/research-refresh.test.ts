import { JOB_PRIORITIES } from "@loomcast/contracts";
import {
  jobs,
  researchAccounts,
  researchScans,
  researchSettings,
  researchTasks,
  researchVideos,
} from "@loomcast/db";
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

async function pageRow(pageId: string) {
  const [row] = await testDb.db
    .select()
    .from(researchAccounts)
    .where(eq(researchAccounts.id, pageId));
  if (row === undefined) throw new Error("no page");
  return row;
}

/** Adds a page and cancels its first listing, so it is due and idle. */
async function idlePage(
  h: ResearchHarness,
  handle: string,
  options: { platform?: "tiktok" | "youtube" | "facebook"; extractPolicy?: "all_new" } = {},
) {
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: options.platform ?? "tiktok", ...options },
    h.actor,
  );
  if (added === null) throw new Error("no page");
  for (const task of await tasksOf(added.page.id)) await h.research.tasks.cancel(task.id, h.actor);
  return added.page;
}

/** The page's first listing, as a studio Mac sends it with its job token. */
async function firstListing(h: ResearchHarness, pageId: string, listing: unknown) {
  const [task] = await tasksOf(pageId);
  if (task === undefined) throw new Error("no listing task");
  return h.research.ingest.listing(task.id, listing, jobToken(h.userId, task.jobId));
}

/** Ten posts: 1 to 4 have ten times the views (4 is an image), 3 was posted 40 days ago. */
function breakoutListing(handle: string) {
  const listing = tiktokListing(10, {
    handle,
    views: (n) => (n <= 4 ? 100_000 : 10_000),
    postedAt: (n) => (n === 3 ? new Date(T0.getTime() - 40 * DAY).toISOString() : null),
  });
  const image = listing.listed[3];
  if (image !== undefined) image.kind = "image";
  return listing;
}

describe("the scheduled refresh", () => {
  it("refreshes due active pages only, and moves their next refresh a cadence ahead", async () => {
    const h = await researchHarness(testDb.db);
    const due = await idlePage(h, "due.page");
    const later = await idlePage(h, "later.page");
    await testDb.db
      .update(researchAccounts)
      .set({ nextRefreshAt: new Date(T0.getTime() + DAY) })
      .where(eq(researchAccounts.id, later.id));
    const paused = await idlePage(h, "paused.page");
    await h.research.pages.update(paused.id, { status: "paused" }, h.actor);
    const manual = await idlePage(h, "manual.page");
    await h.research.pages.update(manual.id, { refreshCadence: "manual" }, h.actor);
    const archived = await idlePage(h, "archived.page");
    await h.research.pages.update(archived.id, { status: "archived" }, h.actor);
    const facebook = await idlePage(h, "realengineering", { platform: "facebook" });
    // A page whose first listing is still on its way is left alone.
    const listing = await h.research.pages.add(
      h.workspaceId,
      { input: "@still.listing", platform: "youtube" },
      h.actor,
    );

    expect(await h.research.refresh.sweep({ workspaceId: h.workspaceId })).toEqual({
      refreshed: 1,
      held: 0,
    });
    const [scan] = await testDb.db
      .select()
      .from(researchScans)
      .where(eq(researchScans.accountId, due.id));
    expect(scan).toMatchObject({ kind: "refresh", status: "listing", createdBy: null });
    const [list] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.scanId, scan?.id ?? ""));
    expect(list).toMatchObject({ kind: "list", status: "queued" });
    const [job] = await testDb.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, list?.jobId ?? ""));
    expect(job).toMatchObject({ priority: JOB_PRIORITIES.batch, createdBy: h.userId });
    // Weekly, ±20%.
    const next = (await pageRow(due.id)).nextRefreshAt?.getTime() ?? 0;
    expect(next).toBeGreaterThanOrEqual(T0.getTime() + 7 * DAY * 0.8);
    expect(next).toBeLessThanOrEqual(T0.getTime() + 7 * DAY * 1.2);
    expect((await pageRow(facebook.id)).nextRefreshAt).toBeNull();
    for (const id of [later.id, paused.id, manual.id, archived.id]) {
      expect(
        await testDb.db.select().from(researchScans).where(eq(researchScans.accountId, id)),
      ).toEqual([]);
    }
    expect(await tasksOf(listing?.page.id ?? "")).toHaveLength(1);

    // Nothing is due again until the next cadence.
    expect(await h.research.refresh.sweep()).toMatchObject({ refreshed: 0 });
  });

  it("holds pages over today's listings cap until the next day", async () => {
    const h = await researchHarness(testDb.db);
    await testDb.db
      .insert(researchSettings)
      .values({ workspaceId: h.workspaceId, listingsPerDay: 2 });
    const pages = [
      await idlePage(h, "cap.one"),
      await idlePage(h, "cap.two"),
      await idlePage(h, "cap.three"),
    ];
    expect(await h.research.refresh.sweep({ workspaceId: h.workspaceId })).toEqual({
      refreshed: 2,
      held: 1,
    });
    // The one left over is still due.
    const stillDue = [];
    for (const page of pages) {
      if ((await pageRow(page.id)).nextRefreshAt?.getTime() === T0.getTime()) stillDue.push(page);
    }
    expect(stillDue).toHaveLength(1);
    const held = stillDue[0]?.id ?? "";
    expect(await h.research.refresh.sweep({ workspaceId: h.workspaceId })).toEqual({
      refreshed: 0,
      held: 1,
    });

    h.clock.advance(DAY);
    expect(await h.research.refresh.sweep({ workspaceId: h.workspaceId })).toEqual({
      refreshed: 1,
      held: 0,
    });
    const scans = await testDb.db
      .select()
      .from(researchScans)
      .where(eq(researchScans.accountId, held));
    expect(scans).toHaveLength(1);
  });

  it("extracts a listing's recent breakouts at full depth under the breakouts policy", async () => {
    const h = await researchHarness(testDb.db);
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "@breakouts", platform: "tiktok" },
      h.actor,
    );
    const pageId = added?.page.id ?? "";
    const result = await firstListing(h, pageId, breakoutListing("breakouts"));
    expect(result.queuedExtractions).toBe(2);
    const extracts = (await tasksOf(pageId)).filter((task) => task.kind === "extract");
    const posts = await testDb.db
      .select()
      .from(researchVideos)
      .where(eq(researchVideos.accountId, pageId));
    const captionOf = new Map(posts.map((post) => [post.id, post.caption]));
    expect(extracts.map((task) => captionOf.get(task.videoId ?? "")).sort()).toEqual([
      "Post 1",
      "Post 2",
    ]);
    for (const task of extracts) {
      expect(task).toMatchObject({ scanId: null, args: { depth: "full" }, status: "queued" });
      const [job] = await testDb.db
        .select()
        .from(jobs)
        .where(eq(jobs.id, task.jobId ?? ""));
      expect(job?.priority).toBe(JOB_PRIORITIES.batch);
    }
    // Asked again, the same page picks nothing: its breakouts are queued.
    const page = await pageRow(pageId);
    expect((await h.research.refresh.picks(testDb.db, page, [])).posts).toEqual([]);
  });

  it("extracts every new post at quick depth under all_new, and nothing under manual", async () => {
    const h = await researchHarness(testDb.db);
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "@all.new", platform: "tiktok", extractPolicy: "all_new" },
      h.actor,
    );
    const pageId = added?.page.id ?? "";
    const result = await firstListing(h, pageId, tiktokListing(3, { handle: "all.new" }));
    expect(result.queuedExtractions).toBe(3);
    const extracts = (await tasksOf(pageId)).filter((task) => task.kind === "extract");
    expect(extracts.map((task) => task.args)).toEqual([
      { depth: "quick" },
      { depth: "quick" },
      { depth: "quick" },
    ]);

    const manual = await h.research.pages.add(
      h.workspaceId,
      { input: "@manual.policy", platform: "tiktok", extractPolicy: "manual" },
      h.actor,
    );
    const quiet = await firstListing(h, manual?.page.id ?? "", breakoutListing("manual.policy"));
    expect(quiet.queuedExtractions).toBe(0);
  });

  it("holds a refresh's extractions over the daily cap until the next local midnight", async () => {
    const h = await researchHarness(testDb.db);
    await testDb.db
      .insert(researchSettings)
      .values({ workspaceId: h.workspaceId, extractionsPerDay: 1 });
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "@capped.extracts", platform: "tiktok" },
      h.actor,
    );
    const pageId = added?.page.id ?? "";
    await firstListing(h, pageId, breakoutListing("capped.extracts"));
    const extracts = (await tasksOf(pageId)).filter((task) => task.kind === "extract");
    const starts = await Promise.all(
      extracts.map(async (task) => {
        const [job] = await testDb.db
          .select()
          .from(jobs)
          .where(and(eq(jobs.id, task.jobId ?? "")));
        return job?.notBefore?.getTime() ?? T0.getTime();
      }),
    );
    // The workspace is in UTC: one starts today, paced after the listing; the other tomorrow.
    const midnight = new Date("2026-12-05T00:00:00.000Z").getTime();
    expect(starts.sort((a, b) => a - b)).toEqual([expect.any(Number), midnight]);
    expect(starts[0]).toBeLessThan(T0.getTime() + 10 * 60_000);
  });
});
