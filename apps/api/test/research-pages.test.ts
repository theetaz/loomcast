import type { ResearchPage, ResearchPageDetail } from "@loomcast/contracts";
import { researchAccounts, researchVideos } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, insertUser, insertWorkspace, login, send, type TestApp } from "./support";

let testDb: TestDb;
let h: TestApp;
let cookie: string;
let userId: string;

beforeAll(async () => {
  testDb = await createTestDb();
  h = createTestApp(testDb.db);
  const user = await insertUser(testDb.db);
  userId = user.id;
  ({ cookie } = await login(h.app, user.email));
});

afterAll(async () => {
  await testDb.drop();
});

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function addPages(workspaceId: string, pages: { input: string; platform?: string }[]) {
  return send(h.app, "POST", `/api/workspaces/${workspaceId}/research/pages`, {
    cookie,
    body: { pages },
  });
}

async function error(response: Response) {
  return ((await response.json()) as { error: { code: string; details?: unknown } }).error;
}

describe("adding research pages", () => {
  it("reads a link or a handle on each of the six platforms", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    const response = await addPages(workspaceId, [
      { input: "https://www.instagram.com/Nat.Geo/" },
      { input: "https://www.tiktok.com/@mildly.elsewhere" },
      { input: "@animagraffs", platform: "youtube" },
      { input: "https://www.facebook.com/realengineering" },
      { input: "threads.net/@engineering.daily" },
      { input: "wonderofscience", platform: "x" },
    ]);
    expect(response.status).toBe(201);
    const { pages } = await json<{ pages: ResearchPage[] }>(response);
    expect(pages.map((page) => `${page.platform}:${page.handle}`)).toEqual([
      "instagram:nat.geo",
      "tiktok:mildly.elsewhere",
      "youtube:animagraffs",
      "facebook:realengineering",
      "threads:engineering.daily",
      "x:wonderofscience",
    ]);
    expect(pages[0]).toMatchObject({
      profileUrl: "https://www.instagram.com/nat.geo/",
      status: "active",
      refreshCadence: "weekly",
      extractPolicy: "breakouts",
      listSource: null,
      lastListedAt: null,
      postCount: 0,
      activeScan: null,
      relevanceParts: { topics: null, keywords: null, formats: null, judged: null, reason: null },
    });
    // Nothing is fetched to add a page; it is due for its first listing at once.
    expect(pages[0]?.nextRefreshAt).toBe(h.clock.now().toISOString());

    const listed = await json<{ items: ResearchPage[] }>(
      await send(h.app, "GET", `/api/workspaces/${workspaceId}/research/pages?platform=x`, {
        cookie,
      }),
    );
    expect(listed.items.map((page) => page.handle)).toEqual(["wonderofscience"]);
    const searched = await json<{ items: ResearchPage[] }>(
      await send(h.app, "GET", `/api/workspaces/${workspaceId}/research/pages?q=ELSEWH`, {
        cookie,
      }),
    );
    expect(searched.items.map((page) => page.handle)).toEqual(["mildly.elsewhere"]);
  });

  it("points at the line that does not parse, and adds nothing", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    for (const lines of [
      [{ input: "https://www.tiktok.com/@ok" }, { input: "@no platform", platform: "tiktok" }],
      [{ input: "https://www.tiktok.com/@ok" }, { input: "@handle-without-platform" }],
      [{ input: "https://www.tiktok.com/@ok" }, { input: "https://www.tiktok.com/@ok" }],
    ]) {
      const response = await addPages(workspaceId, lines);
      expect(response.status).toBe(400);
      const { code, details } = await error(response);
      expect(code).toBe("validation_failed");
      expect(details).toEqual([expect.objectContaining({ path: "pages.1.input" })]);
    }
    const rows = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.workspaceId, workspaceId));
    expect(rows).toEqual([]);
  });

  it("refuses a page the workspace follows, but tracks a suggestion", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    const [first] = (
      await json<{ pages: ResearchPage[] }>(
        await addPages(workspaceId, [{ input: "https://x.com/gearheads" }]),
      )
    ).pages;
    const again = await addPages(workspaceId, [
      { input: "https://www.tiktok.com/@fresh" },
      { input: "@GearHeads", platform: "x" },
    ]);
    expect(again.status).toBe(409);
    expect((await error(again)).details).toEqual({
      reason: "duplicate",
      index: 1,
      pageId: first?.id,
    });

    const [suggested] = await testDb.db
      .insert(researchAccounts)
      .values({
        workspaceId,
        platform: "tiktok",
        handle: "bigmachines",
        source: "discovered",
        status: "suggested",
      })
      .returning();
    const tracked = await addPages(workspaceId, [{ input: "https://www.tiktok.com/@bigmachines" }]);
    expect(tracked.status).toBe(201);
    const { pages } = await json<{ pages: ResearchPage[] }>(tracked);
    expect(pages[0]).toMatchObject({ id: suggested?.id, status: "active" });
  });

  it("follows at most 100 pages", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    await testDb.db.insert(researchAccounts).values(
      Array.from({ length: 99 }, (_, i) => ({
        workspaceId,
        platform: "tiktok" as const,
        handle: `page${i}`,
        source: "tracked" as const,
        status: i % 2 === 0 ? ("active" as const) : ("paused" as const),
      })),
    );
    // Archived pages keep their data but do not count.
    await testDb.db.insert(researchAccounts).values({
      workspaceId,
      platform: "tiktok",
      handle: "old",
      source: "tracked",
      status: "archived",
    });
    const over = await addPages(workspaceId, [
      { input: "@one", platform: "x" },
      { input: "@two", platform: "x" },
    ]);
    expect(over.status).toBe(409);
    expect((await error(over)).details).toMatchObject({ reason: "limit" });
    expect((await addPages(workspaceId, [{ input: "@one", platform: "x" }])).status).toBe(201);
  });
});

describe("changing a research page", () => {
  async function page(workspaceId: string, input: string, platform?: string) {
    const response = await addPages(workspaceId, [{ input, ...(platform ? { platform } : {}) }]);
    const { pages } = await json<{ pages: ResearchPage[] }>(response);
    if (pages[0] === undefined) throw new Error("no page");
    return pages[0];
  }

  function patch(id: string, body: unknown) {
    return send(h.app, "PATCH", `/api/research/pages/${id}`, { cookie, body });
  }

  it("changes cadence and policy, pauses, resumes and archives", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    const created = await page(workspaceId, "https://www.tiktok.com/@cadence");

    const daily = await json<ResearchPage>(
      await patch(created.id, { refreshCadence: "daily", extractPolicy: "all_new" }),
    );
    expect(daily).toMatchObject({ refreshCadence: "daily", extractPolicy: "all_new" });
    // Never listed: still due now.
    expect(daily.nextRefreshAt).toBe(h.clock.now().toISOString());

    const paused = await json<ResearchPage>(await patch(created.id, { status: "paused" }));
    expect(paused).toMatchObject({ status: "paused", nextRefreshAt: null });
    const manual = await json<ResearchPage>(
      await patch(created.id, { status: "active", refreshCadence: "manual" }),
    );
    expect(manual).toMatchObject({ status: "active", nextRefreshAt: null });
    const archived = await json<ResearchPage>(await patch(created.id, { status: "archived" }));
    expect(archived).toMatchObject({ status: "archived", nextRefreshAt: null });

    expect((await patch(created.id, { status: "suggested" })).status).toBe(400);
    expect((await patch(created.id, {})).status).toBe(400);
  });

  it("schedules the next listing from the last one, within ±20% of the cadence", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    const created = await page(workspaceId, "@listed", "youtube");
    const listedAt = new Date(h.clock.now().getTime() - 60_000);
    await testDb.db
      .update(researchAccounts)
      .set({ lastListedAt: listedAt })
      .where(eq(researchAccounts.id, created.id));
    const weekly = await json<ResearchPage>(await patch(created.id, { refreshCadence: "weekly" }));
    const gap = Date.parse(weekly.nextRefreshAt ?? "") - listedAt.getTime();
    const week = 7 * 24 * 60 * 60_000;
    expect(gap).toBeGreaterThanOrEqual(week * 0.8);
    expect(gap).toBeLessThanOrEqual(week * 1.2);
  });

  it("pins a judged relevance by hand and unpins it", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    const created = await page(workspaceId, "@judged", "tiktok");
    const pinned = await json<ResearchPage>(await patch(created.id, { judged: 0.8 }));
    expect(pinned).toMatchObject({
      relevancePinned: true,
      relevance: 0.8,
      relevanceParts: { judged: 0.8, reason: "Set by hand." },
    });
    const unpinned = await json<ResearchPage>(await patch(created.id, { judged: null }));
    expect(unpinned).toMatchObject({ relevancePinned: false, relevance: null });
  });

  it("serves the profile and deletes a page with its posts", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    const created = await page(workspaceId, "https://www.tiktok.com/@profile");
    await testDb.db.insert(researchVideos).values(
      [
        { kind: "video" as const, durationS: 70, outlierScore: 4, views: 4_000 },
        { kind: "video" as const, durationS: 20, outlierScore: 1, views: 1_000 },
        { kind: "image" as const, durationS: null, outlierScore: 0.5, views: 500 },
      ].map((post, i) => ({
        ...post,
        workspaceId,
        accountId: created.id,
        platform: "tiktok" as const,
        externalId: `730000000000000${i}`,
        source: "agent" as const,
      })),
    );

    const detail = await json<ResearchPageDetail>(
      await send(h.app, "GET", `/api/research/pages/${created.id}`, { cookie }),
    );
    expect(detail.page).toMatchObject({ id: created.id, postCount: 3, breakouts90d: 1 });
    expect(detail.formats).toEqual([
      { key: "video", posts: 2, share: 0.667, medianOutlier: 2.5 },
      { key: "image", posts: 1, share: 0.333, medianOutlier: 0.5 },
    ]);
    expect(detail.lengths.map((row) => row.key)).toEqual(["15_30s", "60_180s"]);
    expect(detail).toMatchObject({ followersChange30d: null, latestReportEntryId: null });

    const removed = await send(h.app, "DELETE", `/api/research/pages/${created.id}`, { cookie });
    expect(removed.status).toBe(204);
    expect(
      await testDb.db.select().from(researchVideos).where(eq(researchVideos.accountId, created.id)),
    ).toEqual([]);
    expect((await send(h.app, "GET", `/api/research/pages/${created.id}`, { cookie })).status).toBe(
      404,
    );
  });
});
