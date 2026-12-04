import {
  researchFrames,
  researchPostIntel,
  researchPostShots,
  researchTasks,
  researchVideos,
} from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bigintToHash, hashToBigint } from "../src/modules/research/intel";
import {
  intelFor,
  jobToken,
  type ResearchHarness,
  researchHarness,
  tiktokListing,
} from "./research-support";

let testDb: TestDb;
let h: ResearchHarness;
let from = 5_000;

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
});

afterAll(async () => {
  await testDb.drop();
});

async function extraction() {
  from += 10;
  const handle = `ingest${from}`;
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  const pageId = added?.page.id ?? "";
  const [listTask] = await testDb.db
    .select()
    .from(researchTasks)
    .where(eq(researchTasks.accountId, pageId));
  await h.research.listings.store(pageId, tiktokListing(1, { handle, from }), { source: "agent" });
  const [post] = await testDb.db
    .select()
    .from(researchVideos)
    .where(eq(researchVideos.accountId, pageId));
  if (post === undefined || listTask === undefined) throw new Error("no post");
  const result = await h.research.posts.extract({ videoIds: [post.id] }, h.actor);
  const [task] = await testDb.db
    .select()
    .from(researchTasks)
    .where(eq(researchTasks.id, result.results[0]?.task?.id ?? ""));
  if (task === undefined) throw new Error("no task");
  return { task, post, listTask, handle, pageId };
}

describe("ingesting a research job's results", () => {
  it("stores a listing sent with the list task's own job token", async () => {
    const { listTask, handle, pageId } = await extraction();
    const result = await h.research.ingest.listing(
      listTask.id,
      tiktokListing(3, { handle, from: 90_000 }),
      jobToken(h.userId, listTask.jobId),
    );
    expect(result).toEqual({ pageId, created: 3, updated: 0, snapshots: 3, queuedExtractions: 0 });
  });

  it("writes intel, shots and frames in one go and serves them on the post page", async () => {
    const { task, post } = await extraction();
    const sent = intelFor(post);
    const written = await h.research.ingest.intel(task.id, sent, jobToken(h.userId, task.jobId));
    expect(written).toEqual({ videoId: post.id, written: true });

    const [intel] = await testDb.db
      .select()
      .from(researchPostIntel)
      .where(eq(researchPostIntel.videoId, post.id));
    expect(intel).toMatchObject({
      workspaceId: h.workspaceId,
      intelVersion: 1,
      depth: "full",
      cmVersion: "0.21.0",
      hookPhash: hashToBigint("8f3a1c0e5b7d2946"),
    });
    expect(intel?.styleVec?.length).toBe(192);
    const shots = await testDb.db
      .select()
      .from(researchPostShots)
      .where(eq(researchPostShots.videoId, post.id));
    expect(shots).toHaveLength(3);
    const frames = await testDb.db
      .select()
      .from(researchFrames)
      .where(eq(researchFrames.videoId, post.id))
      .orderBy(asc(researchFrames.idx));
    expect(frames.map((frame) => [frame.idx, frame.role, frame.workspaceId])).toEqual([
      [0, "hook", h.workspaceId],
      [1, "shot", h.workspaceId],
      [2, "end", h.workspaceId],
    ]);
    // ff00… is negative as a signed 64-bit integer and reads back as the same hex.
    expect(frames[0]?.phash).toBeLessThan(0n);
    expect(bigintToHash(frames[0]?.phash ?? 0n)).toBe("ff00000000000001");

    const detail = await h.research.posts.get(post.id);
    expect(detail?.post).toMatchObject({
      extractStatus: "done",
      hasIntel: true,
      hook: "If you dig a hole sideways",
    });
    expect(detail?.intel).toMatchObject({
      depth: "full",
      hookPhash: "8f3a1c0e5b7d2946",
      summary: "A build ladder.",
      source: { platform: "tiktok", externalId: post.externalId },
    });
    expect(detail?.intel?.styleVec).toEqual(sent.styleVec);
    expect(detail?.shots.map((shot) => shot.role)).toEqual(["hook", "info", "info"]);
    expect(detail?.frames[0]).toMatchObject({
      phash: "ff00000000000001",
      layout: [0, 0, 0, 0, 0.2, 0, 0, 0.4, 1],
    });
    expect(detail?.task).toMatchObject({ id: task.id, kind: "extract" });
    // No storage in tests: the sprite cannot be signed.
    expect(detail?.sprite).toBeNull();
  });

  it("writes nothing for an invalid intel, and nothing twice", async () => {
    const { task, post } = await extraction();
    const token = jobToken(h.userId, task.jobId);
    await expect(
      h.research.ingest.intel(task.id, intelFor(post, { hookPhash: "NOT-HEX" }), token),
    ).rejects.toMatchObject({ status: 400, code: "validation_failed" });
    await expect(
      h.research.ingest.intel(
        task.id,
        intelFor(post, { shots: [], frames: [], takeaways: Array(11).fill("a") }),
        token,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      await testDb.db
        .select()
        .from(researchPostIntel)
        .where(eq(researchPostIntel.videoId, post.id)),
    ).toEqual([]);

    expect((await h.research.ingest.intel(task.id, intelFor(post), token)).written).toBe(true);
    expect(
      (await h.research.ingest.intel(task.id, intelFor(post, { summary: "Again" }), token)).written,
    ).toBe(false);
    // A newer cm replaces it, shots and frames included.
    const newer = intelFor(post, { cmVersion: "0.22.0", shots: [], frames: [] });
    expect((await h.research.ingest.intel(task.id, newer, token)).written).toBe(true);
    expect(
      await testDb.db
        .select()
        .from(researchPostShots)
        .where(eq(researchPostShots.videoId, post.id)),
    ).toEqual([]);
  });

  it("refuses another task's token, a person, an ended task and another post", async () => {
    const { task, post } = await extraction();
    const other = await extraction();
    await expect(
      h.research.ingest.intel(task.id, intelFor(post), jobToken(h.userId, other.task.jobId)),
    ).rejects.toMatchObject({ status: 409, details: { reason: "not_your_task" } });
    await expect(h.research.ingest.intel(task.id, intelFor(post), h.actor)).rejects.toMatchObject({
      status: 409,
      details: { reason: "not_your_task" },
    });
    await expect(
      h.research.ingest.listing(task.id, tiktokListing(1), jobToken(h.userId, task.jobId)),
    ).rejects.toMatchObject({ status: 409, details: { reason: "wrong_task" } });
    await expect(
      h.research.ingest.intel(task.id, intelFor(other.post), jobToken(h.userId, task.jobId)),
    ).rejects.toMatchObject({ status: 409, details: { reason: "wrong_post" } });
    await h.research.tasks.cancel(task.id, h.actor);
    await expect(
      h.research.ingest.intel(task.id, intelFor(post), jobToken(h.userId, task.jobId)),
    ).rejects.toMatchObject({ status: 409, details: { reason: "task_ended" } });
    await expect(
      h.research.ingest.intel("00000000-0000-4000-8000-000000000000", intelFor(post), h.actor),
    ).rejects.toMatchObject({ status: 404 });
  });
});
