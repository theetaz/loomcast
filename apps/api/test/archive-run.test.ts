import { randomBytes } from "node:crypto";
import type {
  ArchivePreview,
  ArchiveRun,
  ArchiveSettings,
  ArchiveStorage,
  ContentItem,
  KeptDeleteResponse,
  KeptPage,
  OffsetPage,
} from "@loomcast/contracts";
import { archiveRuns, assetArchives, assets, scheduledPosts } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type ArchiveHarness,
  assetStatus,
  createArchiveHarness,
  DAY,
  hasObject,
  seedPost,
} from "./archive-support";
import { send } from "./support";

let h: ArchiveHarness;
const NOW = new Date("2026-11-20T05:00:00.000Z");

beforeEach(async () => {
  h = await createArchiveHarness({ now: NOW });
});

afterEach(async () => {
  await h.close();
});

async function json<T>(response: Response): Promise<T> {
  expect(response.status, await response.clone().text()).toBeLessThan(300);
  return (await response.json()) as T;
}

function get<T>(path: string, cookie = h.owner.cookie): Promise<T> {
  return send(h.t.app, "GET", path, { cookie }).then((response) => json<T>(response));
}

async function startRun(body: unknown = { mode: "live" }): Promise<Response> {
  return send(h.t.app, "POST", "/api/archive/runs", { cookie: h.owner.cookie, body });
}

async function latestRun(): Promise<ArchiveRun> {
  const page = await get<OffsetPage<ArchiveRun>>("/api/archive/runs?pageSize=1");
  const run = page.items[0];
  if (run === undefined) throw new Error("no run");
  return run;
}

describe("archive policy", () => {
  it("starts off and is owner-only", async () => {
    const settings = await get<ArchiveSettings>("/api/archive/settings");
    expect(settings).toMatchObject({
      enabled: false,
      afterDays: 30,
      minBytes: 1_000_000,
      runHourUtc: 3,
      maxGbPerRun: 5,
      publicCopyTtlDays: 14,
      workspaceIds: null,
      nextRunAt: null,
    });
    for (const [method, path] of [
      ["GET", "/api/archive/settings"],
      ["GET", "/api/archive/preview"],
      ["GET", "/api/archive/kept"],
      ["GET", "/api/archive/storage"],
      ["GET", "/api/archive/runs"],
      ["POST", "/api/archive/runs"],
      ["POST", "/api/archive/kept/delete"],
    ] as const) {
      const response = await send(h.t.app, method, path, {
        cookie: h.admin.cookie,
        ...(method === "POST" ? { body: { assetIds: [h.owner.id] } } : {}),
      });
      expect(response.status, `${method} ${path}`).toBe(403);
    }
  });

  it("saves a valid policy and refuses values out of range", async () => {
    await h.connect();
    const valid = {
      enabled: true,
      afterDays: 45,
      minBytes: 2_500_000,
      runHourUtc: 6,
      maxGbPerRun: 10,
      publicCopyTtlDays: 7,
      workspaceIds: [h.workspaceId],
    };
    const saved = await json<ArchiveSettings>(
      await send(h.t.app, "PUT", "/api/archive/settings", { cookie: h.owner.cookie, body: valid }),
    );
    expect(saved).toMatchObject(valid);
    expect(saved.nextRunAt).toBe("2026-11-20T06:00:00.000Z");
    const bad = await send(h.t.app, "PUT", "/api/archive/settings", {
      cookie: h.owner.cookie,
      body: { ...valid, afterDays: 0, runHourUtc: 24 },
    });
    expect(bad.status).toBe(400);
  });

  it("does nothing on the hourly check while automatic archiving is off", async () => {
    await h.connect();
    const seeded = await seedPost(h);
    await h.deps.scheduler.ensureRecurring();
    await h.drain();
    expect(await h.db.select().from(archiveRuns)).toEqual([]);
    expect(await assetStatus(h, seeded.assetId)).toBe("ready");
  });

  it("starts one scheduled run a day once the run hour has come", async () => {
    await h.connect();
    const seeded = await seedPost(h);
    await send(h.t.app, "PUT", "/api/archive/settings", {
      cookie: h.owner.cookie,
      body: {
        enabled: true,
        afterDays: 30,
        minBytes: 1_000_000,
        runHourUtc: 3,
        maxGbPerRun: 5,
        publicCopyTtlDays: 14,
        workspaceIds: null,
      },
    });
    await h.deps.scheduler.ensureRecurring();
    await h.drain();
    const runs = await h.db.select().from(archiveRuns);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ trigger: "schedule", status: "finished", archived: 1 });
    expect(await assetStatus(h, seeded.assetId)).toBe("archived");
    // The next hourly check the same day starts nothing.
    h.t.clock.advance(60 * 60_000);
    await h.drain();
    expect(await h.db.select().from(archiveRuns)).toHaveLength(1);
  });
});

describe("eligibility", () => {
  it("archives only media of published posts that went out long enough ago", async () => {
    await h.connect();
    const published = await seedPost(h);
    const retried = await seedPost(h, { attempts: 3 });
    const recent = await seedPost(h, { daysAgo: 10 });
    const failed = await seedPost(h, { status: "failed" });
    const cancelled = await seedPost(h, { status: "cancelled" });
    const missed = await seedPost(h, { status: "missed" });
    const queued = await seedPost(h, { status: "queued", daysAgo: -2 });
    const small = await seedPost(h, { bytes: 500_000 });
    // A published item with another post still waiting on a channel stays.
    const waiting = await seedPost(h);
    await h.db.insert(scheduledPosts).values({
      itemId: waiting.itemId,
      channelId: (await seedPost(h, { status: "planned" })).channelId,
      scheduledAt: new Date(NOW.getTime() + DAY),
      status: "planned",
    });

    const preview = await get<ArchivePreview>("/api/archive/preview");
    expect(preview.eligible).toEqual({
      files: 2,
      bytes: published.body.length + retried.body.length,
      missing: 0,
    });
    expect(preview.kept).toMatchObject({ items: 3, files: 3 });

    const kept = await get<KeptPage>("/api/archive/kept");
    expect(kept.items.map((item) => item.itemId).sort()).toEqual(
      [failed.itemId, cancelled.itemId, missed.itemId].sort(),
    );
    expect(kept.items.find((item) => item.itemId === failed.itemId)?.posts).toEqual([
      { platform: "instagram", status: "failed", scheduledAt: expect.any(String) },
    ]);

    expect((await startRun()).status).toBe(201);
    await h.drain();
    expect(await assetStatus(h, published.assetId)).toBe("archived");
    expect(await assetStatus(h, retried.assetId)).toBe("archived");
    for (const stays of [recent, failed, cancelled, missed, queued, small, waiting]) {
      expect(await assetStatus(h, stays.assetId)).toBe("ready");
      expect(hasObject(h, stays.storageKey)).toBe(true);
    }
  });

  it("keeps media of a failed post whatever its age", async () => {
    await h.connect();
    const ancient = await seedPost(h, { status: "failed", daysAgo: 900 });
    await startRun();
    await h.drain();
    expect(await assetStatus(h, ancient.assetId)).toBe("ready");
  });

  it("moves a shared object only when every asset sharing it may go", async () => {
    await h.connect();
    const first = await seedPost(h);
    // A studio file holding the same object rides along; another item's failed post holds it.
    const [studio] = await h.db
      .insert(assets)
      .values({
        workspaceId: h.workspaceId,
        kind: "studio",
        status: "ready",
        bucket: h.target.config.bucket,
        storageKey: first.storageKey,
        filename: "studio-out.mp4",
        mime: "video/mp4",
        bytes: first.body.length,
        sha256: "b".repeat(64),
      })
      .returning();
    const blocked = await seedPost(h);
    const holder = await seedPost(h, {
      status: "failed",
      storageKey: blocked.storageKey,
      body: blocked.body,
    });

    await startRun();
    await h.drain();
    expect(await assetStatus(h, first.assetId)).toBe("archived");
    expect(await assetStatus(h, studio?.id ?? "")).toBe("archived");
    expect(hasObject(h, first.storageKey)).toBe(false);
    const archives = await h.db.select().from(assetArchives);
    expect(new Set(archives.map((row) => row.driveFileId)).size).toBe(1);
    expect(archives.map((row) => row.assetId).sort()).toEqual(
      [first.assetId, studio?.id ?? ""].sort(),
    );

    expect(await assetStatus(h, blocked.assetId)).toBe("ready");
    expect(await assetStatus(h, holder.assetId)).toBe("ready");
    expect(hasObject(h, blocked.storageKey)).toBe(true);
  });
});

describe("an archive run", () => {
  it("uploads in chunks, checks Drive's checksum, then deletes the object", async () => {
    await h.connect();
    h.google.knobs.failNextChunk = true;
    const seeded = await seedPost(h, { title: "Morning Reel: Coffee & Code" });
    const started = await json<ArchiveRun>(await startRun());
    expect(started).toMatchObject({ status: "running", trigger: "manual", mode: "live" });
    await h.drain();

    const run = await latestRun();
    expect(run).toMatchObject({ status: "finished", archived: 1, errorCount: 0, progress: null });
    expect(run.bytesFreed).toBe(seeded.body.length);
    expect(await assetStatus(h, seeded.assetId)).toBe("archived");
    expect(hasObject(h, seeded.storageKey)).toBe(false);

    const [archive] = await h.db
      .select()
      .from(assetArchives)
      .where(eq(assetArchives.assetId, seeded.assetId));
    const file = h.google.files.get(archive?.driveFileId ?? "");
    expect(file?.body?.equals(seeded.body)).toBe(true);
    expect(h.google.pathOf(file?.id ?? "")).toMatch(
      new RegExp(
        `^VPS Backups/loomcast-localhost/media/[a-z0-9-]+/2026/2026-10/2026-10-11_morning-reel-coffee-code_${seeded.assetId.slice(0, 8)}\\.mp4$`,
      ),
    );
    expect(archive?.drivePath).toBe(h.google.pathOf(file?.id ?? ""));
    // 1.2 MB in 256 KiB chunks.
    const chunks = h.google.calls.filter(
      (call) => call.method === "PUT" && call.path === "/upload/drive/v3/files",
    );
    expect(chunks.length).toBeGreaterThanOrEqual(5);

    // A thumbnail frame stands in for the video in lists.
    expect(archive?.thumbnailAssetId).not.toBeNull();
    const [frame] = await h.db
      .select()
      .from(assets)
      .where(eq(assets.id, archive?.thumbnailAssetId ?? ""));
    expect(frame).toMatchObject({ kind: "frame", status: "ready", itemId: seeded.itemId });
    expect(frame?.meta.archiveThumbnailFor).toBe(seeded.assetId);
    const { item } = await get<{ item: ContentItem }>(`/api/content/${seeded.itemId}`);
    expect(item.preview).toEqual({ assetId: frame?.id, type: "image", archive: "archived" });

    expect(h.live.some((event) => event.type === "archive.run.updated")).toBe(true);
    expect(
      h.live.some(
        (event) =>
          event.type === "asset.updated" &&
          event.payload.asset.id === seeded.assetId &&
          event.payload.asset.status === "archived",
      ),
    ).toBe(true);
  });

  it("keeps the object and drops the Drive copy when the checksums differ", async () => {
    await h.connect();
    h.google.knobs.corruptUploads = true;
    const seeded = await seedPost(h);
    await startRun();
    await h.drain();
    const run = await latestRun();
    expect(run.status).toBe("finished");
    expect(run.archived).toBe(0);
    expect(run.errors[0]).toMatchObject({ code: "md5_mismatch", assetId: seeded.assetId });
    expect(await assetStatus(h, seeded.assetId)).toBe("ready");
    expect(hasObject(h, seeded.storageKey)).toBe(true);
    expect(h.google.contentFiles()).toEqual([]);
    expect(await h.db.select().from(assetArchives)).toEqual([]);
  });

  it("goes on without a thumbnail when ffmpeg is missing", async () => {
    await h.close();
    h = await createArchiveHarness({
      now: NOW,
      thumbnails: async () => ({ ok: false, reason: "ffmpeg_missing" }),
    });
    await h.connect();
    const seeded = await seedPost(h);
    await startRun();
    await h.drain();
    expect(await assetStatus(h, seeded.assetId)).toBe("archived");
    const run = await latestRun();
    expect(run.errors.map((error) => error.code)).toEqual(["thumbnail_skipped"]);
    const { item } = await get<{ item: ContentItem }>(`/api/content/${seeded.itemId}`);
    expect(item.preview).toEqual({ assetId: seeded.assetId, type: "video", archive: "archived" });
  });

  it("skips files missing from this server and reports them in the preview", async () => {
    await h.connect();
    const seeded = await seedPost(h);
    h.target.fake?.objects.delete(`${h.target.config.bucket}/${seeded.storageKey}`);
    const preview = await get<ArchivePreview>("/api/archive/preview");
    expect(preview.eligible).toMatchObject({ files: 1, missing: 1 });
    await startRun();
    await h.drain();
    const run = await latestRun();
    expect(run).toMatchObject({ archived: 0, skipped: 1 });
    expect(run.errors[0]?.code).toBe("object_missing");
  });

  it("refuses a second run while one is going, and a run without Drive", async () => {
    const without = await startRun();
    expect(without.status).toBe(409);
    expect(((await without.json()) as { error: { code: string } }).error.code).toBe(
      "archive_unavailable",
    );
    await h.connect();
    expect((await startRun()).status).toBe(201);
    const second = await startRun();
    expect(second.status).toBe(409);
    expect(((await second.json()) as { error: { code: string } }).error.code).toBe(
      "run_in_progress",
    );
  });

  it("makes a dry run that changes nothing", async () => {
    await h.connect();
    const seeded = await seedPost(h);
    await startRun({ mode: "dry_run" });
    await h.drain();
    const run = await latestRun();
    expect(run).toMatchObject({ mode: "dry_run", status: "finished", archived: 1 });
    expect(await assetStatus(h, seeded.assetId)).toBe("ready");
    expect(h.google.contentFiles()).toEqual([]);
  });

  it("deletes public transfer copies older than the TTL, and only those", async () => {
    await h.connect();
    const fake = h.target.fake;
    if (fake === null) throw new Error("the archive tests need the fake S3");
    const put = (key: string, ageDays: number) => {
      fake.objects.set(`${h.target.config.publicBucket}/${key}`, {
        body: randomBytes(1000),
        contentType: "video/mp4",
        cacheControl: null,
        checksum: null,
        lastModified: new Date(NOW.getTime() - ageDays * DAY),
      });
    };
    put("p/OLD/old.mp4", 20);
    put("p/NEW/new.mp4", 3);
    put("keep/other.mp4", 400);
    await startRun();
    await h.drain();
    const keys = [...fake.objects.keys()].filter((key) =>
      key.startsWith(`${h.target.config.publicBucket}/`),
    );
    expect(keys.sort()).toEqual([
      `${h.target.config.publicBucket}/keep/other.mp4`,
      `${h.target.config.publicBucket}/p/NEW/new.mp4`,
    ]);
    expect((await latestRun()).bytesFreed).toBe(1000);
  });

  it("reports storage by kind and workspace", async () => {
    await h.connect();
    const archived = await seedPost(h);
    const kept = await seedPost(h, { status: "failed" });
    await startRun();
    await h.drain();
    const totals = await get<ArchiveStorage>("/api/archive/storage");
    expect(totals.archived).toEqual({ files: 1, bytes: archived.body.length });
    expect(totals.freedBytes).toBe(archived.body.length);
    expect(totals.firstRunAt).not.toBeNull();
    const space = totals.byWorkspace.find((row) => row.workspaceId === h.workspaceId);
    expect(space).toMatchObject({
      archivedBytes: archived.body.length,
      keptBytes: kept.body.length,
    });
    expect(totals.byKind.map((row) => row.kind)).toEqual(["media", "render", "studio", "other"]);
  });
});

describe("kept media", () => {
  it("archives kept media anyway, as a manual run", async () => {
    await h.connect();
    const failed = await seedPost(h, { status: "failed" });
    const response = await send(h.t.app, "POST", "/api/archive/kept/archive", {
      cookie: h.owner.cookie,
      body: { assetIds: [failed.assetId] },
    });
    expect(response.status).toBe(201);
    await h.drain();
    expect(await assetStatus(h, failed.assetId)).toBe("archived");
    expect(hasObject(h, failed.storageKey)).toBe(false);
  });

  it("deletes kept media from the server and keeps the record", async () => {
    const failed = await seedPost(h, { status: "cancelled" });
    const published = await seedPost(h);
    const result = await json<KeptDeleteResponse>(
      await send(h.t.app, "POST", "/api/archive/kept/delete", {
        cookie: h.owner.cookie,
        body: { assetIds: [failed.assetId, published.assetId] },
      }),
    );
    expect(result.deleted).toEqual([failed.assetId]);
    expect(result.failed).toEqual([
      expect.objectContaining({ assetId: published.assetId, code: "not_kept" }),
    ]);
    expect(result.bytesFreed).toBe(failed.body.length);
    expect(await assetStatus(h, failed.assetId)).toBe("discarded");
    expect(hasObject(h, failed.storageKey)).toBe(false);
    expect(hasObject(h, published.storageKey)).toBe(true);
    const detail = await get<{ status: string; archive: unknown }>(`/api/assets/${failed.assetId}`);
    expect(detail).toMatchObject({ status: "discarded", archive: null });
  });
});
