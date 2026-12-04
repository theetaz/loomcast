import { RESEARCH_FRAME_LIMITS } from "@loomcast/contracts";
import {
  assets,
  researchPostIntel,
  researchSettings,
  researchTasks,
  researchVideos,
} from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createS3Storage } from "../src/lib/storage/s3";
import {
  intelFor,
  jobToken,
  type ResearchHarness,
  researchHarness,
  tiktokListing,
} from "./research-support";
import { fakeStorageTarget, putUpload, randomFile, type StorageTarget } from "./storage-support";

let testDb: TestDb;
let target: StorageTarget;
let h: ResearchHarness;
let from = 7_000;

beforeAll(async () => {
  testDb = await createTestDb();
  target = await fakeStorageTarget();
  h = await researchHarness(testDb.db, { storage: createS3Storage(target.config) });
});

afterAll(async () => {
  await target.close();
  await testDb.drop();
});

/** An extraction whose intel is stored, ready for its frames. */
async function extracted(views = 10_000) {
  from += 10;
  const handle = `frames${from}`;
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  const pageId = added?.page.id ?? "";
  await h.research.listings.store(
    pageId,
    tiktokListing(3, { handle, from, views: (n) => (n === from ? views : 1_000) }),
    { source: "agent" },
  );
  const [post] = await testDb.db
    .select()
    .from(researchVideos)
    .where(eq(researchVideos.externalId, `73${String(from).padStart(17, "0")}`));
  if (post === undefined) throw new Error("no post");
  const result = await h.research.posts.extract({ videoIds: [post.id] }, h.actor);
  const [task] = await testDb.db
    .select()
    .from(researchTasks)
    .where(eq(researchTasks.id, result.results[0]?.task?.id ?? ""));
  if (task === undefined) throw new Error("no task");
  const token = jobToken(h.userId, task.jobId);
  await h.research.ingest.intel(task.id, intelFor(post), token);
  return { task, post, token };
}

async function upload(
  taskId: string,
  token: ReturnType<typeof jobToken>,
  frame: "cover" | "sprite",
  size: number,
) {
  const file = randomFile(size);
  const put = await h.research.ingest.putFrame(
    taskId,
    { frame, mime: "image/webp", bytes: size, sha256: file.sha256, width: 320, height: 568 },
    token,
  );
  if (put.upload !== null) expect((await putUpload(put.upload, file.bytes)).status).toBe(200);
  return put.assetId;
}

describe("a post's frames", () => {
  it("are presigned, verified and attached to the post's intel", async () => {
    const { task, post, token } = await extracted();
    const cover = await upload(task.id, token, "cover", 20_000);
    const sprite = await upload(task.id, token, "sprite", 150_000);
    const finalized = await h.research.ingest.finalizeFrames(task.id, [cover, sprite], token);
    expect(finalized.frames).toEqual([
      { assetId: cover, frame: "cover", status: "ready" },
      { assetId: sprite, frame: "sprite", status: "ready" },
    ]);
    const [intel] = await testDb.db
      .select()
      .from(researchPostIntel)
      .where(eq(researchPostIntel.videoId, post.id));
    expect(intel).toMatchObject({ coverAssetId: cover, spriteAssetId: sprite });
    const [stored] = await testDb.db.select().from(assets).where(eq(assets.id, sprite));
    expect(stored).toMatchObject({
      kind: "research_frame",
      mime: "image/webp",
      filename: "keyframes.webp",
    });

    const detail = await h.research.posts.get(post.id);
    expect(detail?.post.coverUrl).toMatch(/^http/);
    expect(detail?.sprite).toMatchObject({
      cols: 6,
      rows: 2,
      cellW: 320,
      cellH: 568,
      url: expect.stringMatching(/^http/),
    });
    const usage = await h.research.usage.get(h.workspaceId);
    expect(usage?.framesBytes).toBe(170_000);
  });

  it("refuse a cover or a sprite over its cap, and frames before the intel", async () => {
    const { task, token } = await extracted();
    await expect(
      upload(task.id, token, "cover", RESEARCH_FRAME_LIMITS.coverBytes + 1),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      upload(task.id, token, "sprite", RESEARCH_FRAME_LIMITS.spriteBytes + 1),
    ).rejects.toMatchObject({ status: 400 });

    from += 10;
    const handle = `nointel${from}`;
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: `@${handle}`, platform: "tiktok" },
      h.actor,
    );
    await h.research.listings.store(added?.page.id ?? "", tiktokListing(1, { handle, from }), {
      source: "agent",
    });
    const [post] = await testDb.db
      .select()
      .from(researchVideos)
      .where(eq(researchVideos.accountId, added?.page.id ?? ""));
    const result = await h.research.posts.extract({ videoIds: [post?.id ?? ""] }, h.actor);
    const [bare] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.id, result.results[0]?.task?.id ?? ""));
    await expect(
      upload(bare?.id ?? "", jobToken(h.userId, bare?.jobId ?? null), "cover", 1_000),
    ).rejects.toMatchObject({ status: 409, details: { reason: "intel_missing" } });
  });

  it("keep the cover and refuse the sprite over the frames budget", async () => {
    const other = await researchHarness(testDb.db, { storage: createS3Storage(target.config) });
    await testDb.db
      .insert(researchSettings)
      .values({ workspaceId: other.workspaceId, framesBudgetBytes: 30_000 });
    const previous = h;
    h = other;
    try {
      const { task, post, token } = await extracted();
      const cover = await upload(task.id, token, "cover", 25_000);
      await h.research.ingest.finalizeFrames(task.id, [cover], token);
      await expect(upload(task.id, token, "sprite", 10_000)).rejects.toMatchObject({
        status: 409,
        details: { reason: "frames_budget" },
      });
      const [intel] = await testDb.db
        .select()
        .from(researchPostIntel)
        .where(eq(researchPostIntel.videoId, post.id));
      expect(intel).toMatchObject({ coverAssetId: cover, spriteAssetId: null });
      const [row] = await testDb.db
        .select()
        .from(researchTasks)
        .where(eq(researchTasks.id, task.id));
      expect(row?.warnings).toEqual([expect.objectContaining({ code: "sprite_skipped" })]);
    } finally {
      h = previous;
    }
  });

  it("drop the oldest sprites but spare breakouts, and report usage", async () => {
    const other = await researchHarness(testDb.db, { storage: createS3Storage(target.config) });
    const previous = h;
    h = other;
    try {
      const plain = await extracted(1_000);
      await h.research.ingest.finalizeFrames(
        plain.task.id,
        [await upload(plain.task.id, plain.token, "sprite", 100_000)],
        plain.token,
      );
      const breakout = await extracted(50_000);
      await h.research.ingest.finalizeFrames(
        breakout.task.id,
        [await upload(breakout.task.id, breakout.token, "sprite", 120_000)],
        breakout.token,
      );
      const [hit] = await testDb.db
        .select()
        .from(researchVideos)
        .where(eq(researchVideos.id, breakout.post.id));
      expect(hit?.outlierScore).toBeGreaterThanOrEqual(3);

      const before = await h.research.usage.get(h.workspaceId);
      expect(before).toMatchObject({
        framesBytes: 220_000,
        extractionsToday: 2,
        listingsToday: 2,
        pages: 2,
      });

      const dropped = await h.research.usage.dropFrames(
        h.workspaceId,
        { freeBytes: 1_000_000 },
        h.actor,
      );
      expect(dropped).toMatchObject({
        droppedSprites: 1,
        freedBytes: 100_000,
        usage: { framesBytes: 120_000 },
      });
      const [plainIntel] = await testDb.db
        .select()
        .from(researchPostIntel)
        .where(eq(researchPostIntel.videoId, plain.post.id));
      expect(plainIntel?.spriteAssetId).toBeNull();
      const [hitIntel] = await testDb.db
        .select()
        .from(researchPostIntel)
        .where(eq(researchPostIntel.videoId, breakout.post.id));
      expect(hitIntel?.spriteAssetId).not.toBeNull();
    } finally {
      h = previous;
    }
  });

  it("change the daily caps within their limits", async () => {
    const usage = await h.research.usage.update(h.workspaceId, { listingsPerDay: 80 }, h.actor);
    expect(usage?.limits).toMatchObject({ listingsPerDay: 80, extractionsPerDay: 150 });
  });
});
