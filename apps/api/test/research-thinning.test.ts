import { researchTasks, researchVideoSnapshots, researchVideos } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type ResearchHarness, researchHarness, T0 } from "./research-support";

const DAY = 24 * 60 * 60_000;

let testDb: TestDb;
let h: ResearchHarness;
let pageId: string;

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: "@thinned", platform: "tiktok" },
    h.actor,
  );
  pageId = added?.page.id ?? "";
});

afterAll(async () => {
  await testDb.drop();
});

async function post(externalId: string, postedAt: Date | null, firstSeenAt = T0) {
  const [row] = await testDb.db
    .insert(researchVideos)
    .values({
      workspaceId: h.workspaceId,
      accountId: pageId,
      platform: "tiktok",
      externalId,
      source: "manual",
      postedAt,
      firstSeenAt,
    })
    .returning();
  if (row === undefined) throw new Error("no post");
  return row;
}

async function snapshots(videoId: string, at: readonly string[]) {
  await testDb.db
    .insert(researchVideoSnapshots)
    .values(at.map((iso, i) => ({ videoId, capturedAt: new Date(iso), views: 1_000 + i })));
}

async function survivors(videoId: string) {
  const rows = await testDb.db
    .select({ at: researchVideoSnapshots.capturedAt })
    .from(researchVideoSnapshots)
    .where(eq(researchVideoSnapshots.videoId, videoId))
    .orderBy(asc(researchVideoSnapshots.capturedAt));
  return rows.map((row) => row.at.toISOString());
}

describe("thinning research history", () => {
  it("keeps every change for 30 days, then one a week, then one a month after a year", async () => {
    // Posted on Wednesday 1 October 2025.
    const thinned = await post("7300000000000000001", new Date("2025-10-01T00:00:00.000Z"));
    await snapshots(thinned.id, [
      // About 10 days old: every change stays.
      "2025-10-11T08:00:00.000Z",
      "2025-10-11T09:00:00.000Z",
      // About 60 days old: the newest of each week stays.
      "2025-12-01T10:00:00.000Z",
      "2025-12-03T10:00:00.000Z",
      "2025-12-08T10:00:00.000Z",
      // About 400 days old: the newest of each month stays.
      "2026-11-05T10:00:00.000Z",
      "2026-11-20T10:00:00.000Z",
      "2026-12-01T10:00:00.000Z",
    ]);
    // Listed without a date 100 days ago: its age counts from then.
    const undated = await post("7300000000000000002", null, new Date(T0.getTime() - 100 * DAY));
    await snapshots(undated.id, ["2026-10-05T10:00:00.000Z", "2026-10-07T10:00:00.000Z"]);

    const first = await h.research.thin();
    expect(first.snapshots).toBe(3);
    expect(await survivors(thinned.id)).toEqual([
      "2025-10-11T08:00:00.000Z",
      "2025-10-11T09:00:00.000Z",
      "2025-12-03T10:00:00.000Z",
      "2025-12-08T10:00:00.000Z",
      "2026-11-20T10:00:00.000Z",
      "2026-12-01T10:00:00.000Z",
    ]);
    expect(await survivors(undated.id)).toEqual(["2026-10-07T10:00:00.000Z"]);
    // A second pass has nothing left to thin.
    expect((await h.research.thin()).snapshots).toBe(0);
  });

  it("deletes research tasks that ended more than 90 days ago", async () => {
    const at = (days: number) => new Date(T0.getTime() - days * DAY);
    const rows = await testDb.db
      .insert(researchTasks)
      .values(
        (
          [
            ["old succeeded", "succeeded", at(120), at(91)],
            ["old failed, never started", "failed", at(100), null],
            ["recent cancelled", "cancelled", at(120), at(10)],
            ["old but still queued", "queued", at(120), null],
          ] as const
        ).map(([label, status, createdAt, finishedAt]) => ({
          workspaceId: h.workspaceId,
          accountId: pageId,
          kind: "list" as const,
          label,
          status,
          createdAt,
          finishedAt,
        })),
      )
      .returning();
    const removed = await h.research.thin();
    expect(removed.tasks).toBe(2);
    const left = await testDb.db
      .select({ label: researchTasks.label })
      .from(researchTasks)
      .where(eq(researchTasks.accountId, pageId));
    const labels = left.map((row) => row.label);
    expect(labels).toEqual(
      expect.arrayContaining(["recent cancelled", "old but still queued", "List @thinned"]),
    );
    expect(labels).not.toContain("old succeeded");
    expect(rows).toHaveLength(4);
  });
});
