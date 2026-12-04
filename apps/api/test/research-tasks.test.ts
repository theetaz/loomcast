import { JOB_PRIORITIES, researchTaskJobKey, type StudioRunWait } from "@loomcast/contracts";
import {
  conversations,
  jobs,
  researchSettings,
  researchTasks,
  researchVideos,
  workspaces,
} from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CapacityReader } from "../src/deps";
import { createResearchCore, type ResearchCore } from "../src/modules/research/core";
import { pairDevice } from "./bridge-support";
import { type ResearchHarness, researchHarness, tiktokListing } from "./research-support";

const MINUTE = 60_000;

let testDb: TestDb;
let h: ResearchHarness;
let research: ResearchCore;
/** What the fake devices module says about every queued job. */
let wait: StudioRunWait = { reason: "no_agent" };
let online = new Set<string>();

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
  const capacity: CapacityReader = {
    snapshot: () => ({ devices: [], queued: { producer: 0, render: 0, tool: 0 } }),
    waitFor: () => wait,
  };
  research = createResearchCore({
    ...h.deps,
    live: { presence: { connectedDevices: () => online }, capacity, clock: h.clock },
  });
});

afterAll(async () => {
  await testDb.drop();
});

async function page(handle: string, platform = "tiktok") {
  const added = await research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: platform as "tiktok" },
    h.actor,
  );
  if (added === null) throw new Error("no page");
  return added.page;
}

async function tasksOf(pageId: string) {
  return testDb.db.select().from(researchTasks).where(eq(researchTasks.accountId, pageId));
}

async function jobOf(jobId: string | null) {
  const [job] = await testDb.db
    .select()
    .from(jobs)
    .where(eq(jobs.id, jobId ?? ""));
  if (job === undefined) throw new Error("no job");
  return job;
}

/** Lists a page's posts, so there are posts to extract. */
async function listed(pageId: string, handle: string, from: number, count = 3) {
  await research.listings.store(pageId, tiktokListing(count, { handle, from }), {
    source: "agent",
  });
  return testDb.db.select().from(researchVideos).where(eq(researchVideos.accountId, pageId));
}

describe("research tasks", () => {
  it("queue a page's first listing once, as interactive work", async () => {
    const added = await page("first.listing");
    const [task] = await tasksOf(added.id);
    expect(task).toMatchObject({
      kind: "list",
      status: "queued",
      label: "List @first.listing",
      attempt: 1,
    });
    const job = await jobOf(task?.jobId ?? null);
    expect(job).toMatchObject({
      type: "research.run",
      priority: JOB_PRIORITIES.interactive,
      idempotencyKey: researchTaskJobKey(task?.id ?? ""),
      payload: {
        workspaceId: h.workspaceId,
        taskId: task?.id,
        tool: "cm.research.page",
        args: { scan: 60 },
        target: { kind: "profile", platform: "tiktok", handle: "first.listing" },
      },
    });
    // Adding it again, or tracking it, queues nothing more.
    await research.pages.add(
      h.workspaceId,
      { input: "@first.listing", platform: "tiktok" },
      h.actor,
    );
    expect(await tasksOf(added.id)).toHaveLength(1);
    // Facebook pages take pasted links: no listing at all.
    const facebook = await page("realengineering", "facebook");
    expect(await tasksOf(facebook.id)).toEqual([]);
  });

  it("pace work of one platform 60 to 120 s apart across the workspace", async () => {
    const pages = [
      await page("paced.one", "x"),
      await page("paced.two", "x"),
      await page("paced.three", "x"),
    ];
    const starts: number[] = [];
    for (const p of pages) {
      const [task] = await tasksOf(p.id);
      const job = await jobOf(task?.jobId ?? null);
      starts.push(job.notBefore?.getTime() ?? h.clock.now().getTime());
    }
    expect(starts[0]).toBe(h.clock.now().getTime());
    for (const [i, start] of starts.slice(1).entries()) {
      const gap = start - (starts[i] as number);
      expect(gap).toBeGreaterThanOrEqual(MINUTE);
      expect(gap).toBeLessThanOrEqual(2 * MINUTE);
    }
  });

  it("extract in batch or on request, and answer reused, done and skipped posts", async () => {
    const p = await page("extracts");
    const posts = await listed(p.id, "extracts", 100, 4);
    const [first, second, third, fourth] = posts;
    if (!first || !second || !third || !fourth) throw new Error("no posts");
    await testDb.db
      .update(researchVideos)
      .set({ extractStatus: "done" })
      .where(eq(researchVideos.id, second.id));
    await testDb.db
      .update(researchVideos)
      .set({ kind: "image", extractStatus: "skipped" })
      .where(eq(researchVideos.id, third.id));
    await testDb.db
      .update(researchVideos)
      .set({ availability: "private_or_removed" })
      .where(eq(researchVideos.id, fourth.id));

    const batch = await research.posts.extract(
      { videoIds: [first.id, second.id, third.id, fourth.id], depth: "quick" },
      h.actor,
      { interactive: false },
    );
    expect(batch.results.map((r) => r.outcome)).toEqual([
      "queued",
      "already_done",
      "skipped",
      "skipped",
    ]);
    const task = batch.results[0]?.task;
    expect(task).toMatchObject({
      kind: "extract",
      postId: first.id,
      status: "queued",
      label: `Extract ${first.externalId}`,
    });
    const [row] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.id, task?.id ?? ""));
    const job = await jobOf(row?.jobId ?? null);
    expect(job).toMatchObject({
      priority: JOB_PRIORITIES.batch,
      payload: {
        tool: "cm.extract",
        args: { depth: "quick" },
        target: { kind: "url", url: first.url },
      },
    });
    const [post] = await testDb.db
      .select()
      .from(researchVideos)
      .where(eq(researchVideos.id, first.id));
    expect(post?.extractStatus).toBe("queued");

    // Asking again answers the task on its way; force runs a done post again.
    const again = await research.posts.extract(
      { videoIds: [first.id, second.id], force: true },
      h.actor,
    );
    expect(again.results.map((r) => [r.outcome, r.task?.id ?? null])).toEqual([
      ["reused", task?.id],
      ["queued", expect.any(String)],
    ]);
    const forced = await testDb.db
      .select()
      .from(researchTasks)
      .where(and(eq(researchTasks.videoId, second.id), eq(researchTasks.kind, "extract")));
    expect((await jobOf(forced[0]?.jobId ?? null)).priority).toBe(JOB_PRIORITIES.interactive);

    await expect(
      research.posts.extract({ videoIds: ["00000000-0000-4000-8000-000000000000"] }, h.actor),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("file an extraction Chat asked for under its conversation", async () => {
    const p = await page("chatty");
    const [post] = await listed(p.id, "chatty", 200, 1);
    const [conversation] = await testDb.db
      .insert(conversations)
      .values({ workspaceId: h.workspaceId, title: "Chat", createdBy: h.userId })
      .returning();
    const [chatJob] = await testDb.db
      .insert(jobs)
      .values({
        type: "producer.chat",
        workspaceId: h.workspaceId,
        conversationId: conversation?.id ?? null,
        payload: {},
        createdBy: h.userId,
      })
      .returning();
    const result = await research.posts.extract(
      { videoIds: [post?.id ?? ""] },
      {
        kind: "token",
        tokenId: "00000000-0000-4000-8000-000000000001",
        userId: h.userId,
        jobId: chatJob?.id ?? null,
      },
    );
    const [row] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.id, result.results[0]?.task?.id ?? ""));
    expect((await jobOf(row?.jobId ?? null)).conversationId).toBe(conversation?.id);
  });

  it("hold work over the daily cap until the next local midnight", async () => {
    const other = await researchHarness(testDb.db);
    await testDb.db
      .update(workspaces)
      .set({ timeZone: "Asia/Colombo" })
      .where(eq(workspaces.id, other.workspaceId));
    await testDb.db
      .insert(researchSettings)
      .values({ workspaceId: other.workspaceId, listingsPerDay: 1 });
    const one = await other.research.pages.add(
      other.workspaceId,
      { input: "@cap.one", platform: "youtube" },
      other.actor,
    );
    const two = await other.research.pages.add(
      other.workspaceId,
      { input: "@cap.two", platform: "tiktok" },
      other.actor,
    );
    const [first] = await tasksOf(one?.page.id ?? "");
    const [held] = await tasksOf(two?.page.id ?? "");
    expect((await jobOf(first?.jobId ?? null)).notBefore).toBeNull();
    // 12:00 UTC is 17:30 in Colombo: tomorrow starts at 18:30 UTC.
    expect((await jobOf(held?.jobId ?? null)).notBefore?.toISOString()).toBe(
      "2026-12-04T18:30:00.000Z",
    );
    const task = await other.research.tasks.get(held?.id ?? "");
    expect(task?.wait).toEqual({ reason: "backoff", retryAt: "2026-12-04T18:30:00.000Z" });
    // "Try now" releases it.
    const released = await other.research.tasks.retryNow(held?.id ?? "", other.actor);
    expect(released?.wait).toEqual({ reason: "no_agent" });
    await expect(other.research.tasks.retryNow(held?.id ?? "", other.actor)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("say why a task waits and which Mac runs it", async () => {
    const p = await page("waits");
    const [row] = await tasksOf(p.id);
    // Paced behind the other TikTok listings: it waits for its start first.
    expect((await research.tasks.get(row?.id ?? ""))?.wait?.reason).toBe("backoff");
    await testDb.db
      .update(jobs)
      .set({ notBefore: null })
      .where(eq(jobs.id, row?.jobId ?? ""));
    for (const reason of ["no_agent", "no_capable_agent", "busy"] as const) {
      wait = reason === "busy" ? { reason, ahead: 2 } : { reason };
      expect((await research.tasks.get(row?.id ?? ""))?.wait).toEqual(wait);
    }
    const device = await pairDevice(testDb.db, h.userId, "Mac mini");
    await testDb.db
      .update(researchTasks)
      .set({ status: "running", deviceId: device.deviceId })
      .where(eq(researchTasks.id, row?.id ?? ""));
    online = new Set([device.deviceId]);
    expect(await research.tasks.get(row?.id ?? "")).toMatchObject({
      status: "running",
      wait: null,
      device: { id: device.deviceId, name: "Mac mini", online: true },
    });
    const listedTasks = await research.tasks.list(h.workspaceId, {
      kind: "list",
      deviceId: device.deviceId,
    });
    expect(listedTasks?.items.map((t) => t.id)).toEqual([row?.id]);
  });

  it("cancel a queued task at once, and every task of a page it deletes", async () => {
    const p = await page("cancels");
    const [row] = await tasksOf(p.id);
    const cancelled = await research.tasks.cancel(row?.id ?? "", h.actor);
    expect(cancelled).toMatchObject({ status: "cancelled", error: { code: "cancelled" } });
    expect((await jobOf(row?.jobId ?? null)).status).toBe("cancelled");

    const doomed = await page("doomed");
    const [doomedTask] = await tasksOf(doomed.id);
    expect(await research.pages.remove(doomed.id, h.actor)).toBe(true);
    expect((await jobOf(doomedTask?.jobId ?? null)).status).toBe("cancelled");
    expect(await tasksOf(doomed.id)).toEqual([]);
  });

  it("page through a workspace's tasks, newest first", async () => {
    const first = await research.tasks.list(h.workspaceId, { limit: 2 });
    expect(first?.items).toHaveLength(2);
    expect(first?.nextCursor).not.toBeNull();
    const second = await research.tasks.list(h.workspaceId, {
      limit: 2,
      cursor: first?.nextCursor ?? "",
    });
    expect(second?.items[0]?.id).not.toBe(first?.items[1]?.id);
  });
});
