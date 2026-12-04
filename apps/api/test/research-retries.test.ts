import { type JobError, type JobEvent, researchTaskJobKey } from "@loomcast/contracts";
import {
  conversations,
  jobs,
  messages,
  researchAccounts,
  researchTasks,
  researchVideos,
} from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { transaction } from "../src/lib/db";
import { createLogger } from "../src/lib/logger";
import { createResearchRunHooks } from "../src/modules/jobs/handlers/research-run";
import type { JobTypeHooks } from "../src/modules/jobs/hooks";
import { toJobSummary } from "../src/modules/jobs/service";
import { pairDevice, type TestDevice } from "./bridge-support";
import { type ResearchHarness, researchHarness, tiktokListing } from "./research-support";

const MINUTE = 60_000;

let testDb: TestDb;
let h: ResearchHarness;
let hooks: JobTypeHooks;
let device: TestDevice;
let from = 1_000;

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
  hooks = createResearchRunHooks({
    db: testDb.db,
    bus: h.bus,
    clock: h.clock,
    logger: createLogger({ level: "silent" }),
    assets: h.deps.assets,
    research: () => h.research,
  });
  device = await pairDevice(testDb.db, h.userId, "Mac mini");
});

afterAll(async () => {
  await testDb.drop();
});

/** A post of a fresh page and its queued extraction task. */
async function queuedExtraction() {
  from += 10;
  const handle = `retry${from}`;
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  const pageId = added?.page.id ?? "";
  await h.research.listings.store(pageId, tiktokListing(1, { handle, from }), { source: "agent" });
  const [post] = await testDb.db
    .select()
    .from(researchVideos)
    .where(eq(researchVideos.accountId, pageId));
  const result = await h.research.posts.extract({ videoIds: [post?.id ?? ""] }, h.actor);
  const [task] = await testDb.db
    .select()
    .from(researchTasks)
    .where(eq(researchTasks.id, result.results[0]?.task?.id ?? ""));
  if (task === undefined || post === undefined) throw new Error("no task");
  return { task, post, pageId };
}

async function job(id: string | null) {
  const [row] = await testDb.db
    .select()
    .from(jobs)
    .where(eq(jobs.id, id ?? ""));
  if (row === undefined) throw new Error("no job");
  return row;
}

async function task(id: string) {
  const [row] = await testDb.db.select().from(researchTasks).where(eq(researchTasks.id, id));
  if (row === undefined) throw new Error("no task");
  return row;
}

async function post(id: string) {
  const [row] = await testDb.db.select().from(researchVideos).where(eq(researchVideos.id, id));
  return row;
}

/** Moves a job to `status` as the lifecycle would, then runs the status hook. */
async function move(
  jobId: string | null,
  status: "running" | "queued" | "failed" | "cancelled",
  error?: JobError,
) {
  const [row] = await testDb.db
    .update(jobs)
    .set({
      status,
      claimedByDevice: status === "running" ? device.deviceId : null,
      startedAt: status === "running" ? h.clock.now() : null,
      error: error ?? null,
      finishedAt: status === "failed" || status === "cancelled" ? h.clock.now() : null,
    })
    .where(eq(jobs.id, jobId ?? ""))
    .returning();
  if (row === undefined) throw new Error("no job");
  await hooks.onStatusChanged?.(toJobSummary(row));
  return row;
}

describe("a research task follows its job", () => {
  it("runs on the job's Mac with its progress, and is requeued after a lost agent", async () => {
    const { task: queued, post: listed } = await queuedExtraction();
    await move(queued.jobId, "running");
    expect(await task(queued.id)).toMatchObject({ status: "running", deviceId: device.deviceId });
    expect((await post(listed.id))?.extractStatus).toBe("running");

    const running = await job(queued.jobId);
    const event: JobEvent = {
      jobId: running.id,
      kind: "status",
      seq: 1,
      data: { state: "signature", progress: 0.4 },
    };
    await transaction(testDb.db, (tx) => hooks.onEvent?.(tx, running, event) ?? Promise.resolve());
    expect((await task(queued.id)).progress).toEqual({ phase: "signature", fraction: 0.4 });

    await move(queued.jobId, "queued");
    expect(await task(queued.id)).toMatchObject({ status: "queued", attempt: 2, progress: null });
    expect((await post(listed.id))?.extractStatus).toBe("queued");
  });

  it("fails an extraction that sent no intel, and succeeds a listing", async () => {
    const { task: queued, post: listed } = await queuedExtraction();
    const row = await move(queued.jobId, "running");
    await transaction(
      testDb.db,
      (tx) =>
        hooks.onSucceeded?.(tx, row, {
          summary: "Extracted",
          data: {},
          cmVersion: "0.21.0",
          warnings: [],
        }) ?? Promise.resolve(),
    );
    expect(await task(queued.id)).toMatchObject({
      status: "failed",
      error: { code: "output_missing" },
    });
    expect((await post(listed.id))?.extractStatus).toBe("failed");

    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "@listed.ok", platform: "x" },
      h.actor,
    );
    const [list] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.accountId, added?.page.id ?? ""));
    const running = await move(list?.jobId ?? null, "running");
    await transaction(
      testDb.db,
      (tx) =>
        hooks.onSucceeded?.(tx, running, {
          summary: "Listed 20 posts",
          data: { posts: 20 },
          cmVersion: "0.21.0",
          warnings: [{ code: "frames_capped", message: "Kept 10 frames." }],
        }) ?? Promise.resolve(),
    );
    expect(await task(list?.id ?? "")).toMatchObject({
      status: "succeeded",
      deviceId: device.deviceId,
      warnings: [{ code: "frames_capped", message: "Kept 10 frames." }],
    });
    // An ended task never moves again.
    await move(list?.jobId ?? null, "queued");
    expect((await task(list?.id ?? "")).status).toBe("succeeded");
  });

  it("retries a rate limit three attempts in all, with the contract's delays or the hint", async () => {
    const { task: queued } = await queuedExtraction();
    const limited = (retryAfterS?: number): JobError => ({
      code: "rate_limited",
      message: "TikTok answered 429.",
      retryable: true,
      ...(retryAfterS === undefined ? {} : { retryAfterS }),
    });
    await move(queued.jobId, "running");
    await move(queued.jobId, "failed", limited());
    const second = await task(queued.id);
    expect(second).toMatchObject({ status: "queued", attempt: 2, error: { code: "rate_limited" } });
    const secondJob = await job(second.jobId);
    expect(secondJob.idempotencyKey).toBe(researchTaskJobKey(queued.id, 2));
    expect(secondJob.notBefore?.getTime()).toBe(h.clock.now().getTime() + 5 * MINUTE);
    expect(await h.research.tasks.get(queued.id)).toMatchObject({ wait: { reason: "backoff" } });

    await move(second.jobId, "running");
    await move(second.jobId, "failed", limited(90));
    const third = await task(queued.id);
    expect(third.attempt).toBe(3);
    const thirdJob = await job(third.jobId);
    expect(thirdJob.idempotencyKey).toBe(researchTaskJobKey(queued.id, 3));
    expect(thirdJob.notBefore?.getTime()).toBe(h.clock.now().getTime() + 90_000);

    await move(third.jobId, "running");
    await move(third.jobId, "failed", limited());
    expect(await task(queued.id)).toMatchObject({
      status: "failed",
      attempt: 3,
      error: { code: "rate_limited" },
    });
  });

  it("retries a network failure once", async () => {
    const { task: queued } = await queuedExtraction();
    const network: JobError = { code: "network", message: "Connection reset.", retryable: true };
    await move(queued.jobId, "failed", network);
    const second = await task(queued.id);
    expect(second.attempt).toBe(2);
    expect((await job(second.jobId)).notBefore?.getTime()).toBe(h.clock.now().getTime() + 30_000);
    await move(second.jobId, "failed", network);
    expect((await task(queued.id)).status).toBe("failed");
  });

  it("marks a post behind a login as unavailable for good, and never retries it", async () => {
    const { task: queued, post: listed } = await queuedExtraction();
    await move(queued.jobId, "failed", {
      code: "login_required",
      message: "TikTok shows a login wall.",
      retryable: false,
    });
    expect(await task(queued.id)).toMatchObject({ status: "failed", attempt: 1 });
    expect(await post(listed.id)).toMatchObject({
      extractStatus: "failed",
      availability: "login_required",
      extractError: { code: "login_required" },
    });
    const again = await h.research.posts.extract({ videoIds: [listed.id], force: true }, h.actor);
    expect(again.results[0]?.outcome).toBe("skipped");
  });

  it("keeps a failed listing's error on its page", async () => {
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "@list.fails", platform: "youtube" },
      h.actor,
    );
    const [list] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.accountId, added?.page.id ?? ""));
    await move(list?.jobId ?? null, "failed", {
      code: "cm_failed",
      message: "panic",
      retryable: false,
    });
    const [page] = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, added?.page.id ?? ""));
    expect(page?.listError).toMatchObject({ code: "cm_failed" });
  });

  it("tells the Chat conversation that asked when the task ends", async () => {
    const { task: queued } = await queuedExtraction();
    const [conversation] = await testDb.db
      .insert(conversations)
      .values({ workspaceId: h.workspaceId, title: "Chat", createdBy: h.userId })
      .returning();
    await testDb.db
      .update(jobs)
      .set({ conversationId: conversation?.id ?? null })
      .where(eq(jobs.id, queued.jobId ?? ""));
    await move(queued.jobId, "cancelled");
    expect(await task(queued.id)).toMatchObject({ status: "cancelled" });
    const said = await testDb.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversation?.id ?? ""));
    expect(said.map((m) => [m.role, (m.content as { text: string }).text])).toEqual([
      ["event", `${queued.label}: cancelled.`],
    ]);
    // The block names the task's page and post, for Chat's cards.
    expect(said[0]?.content).toMatchObject({
      blocks: [
        {
          type: "research_task_end",
          taskId: queued.id,
          kind: queued.kind,
          status: "cancelled",
          pageId: queued.accountId,
          postId: queued.videoId,
        },
      ],
    });
  });
});
