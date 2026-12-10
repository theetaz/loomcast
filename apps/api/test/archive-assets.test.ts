import type { AssetDetail } from "@loomcast/contracts";
import { assetArchives, driveConnections } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type ArchiveHarness,
  assetStatus,
  createArchiveHarness,
  DAY,
  hasObject,
  type SeededPost,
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

/** Connects Drive, seeds a published render and archives it. */
async function archived(): Promise<SeededPost & { fileId: string }> {
  await h.connect();
  const seeded = await seedPost(h);
  const run = await send(h.t.app, "POST", "/api/archive/runs", {
    cookie: h.owner.cookie,
    body: { mode: "live" },
  });
  expect(run.status).toBe(201);
  await h.drain();
  expect(await assetStatus(h, seeded.assetId)).toBe("archived");
  const [row] = await h.db
    .select()
    .from(assetArchives)
    .where(eq(assetArchives.assetId, seeded.assetId));
  return { ...seeded, fileId: row?.driveFileId ?? "" };
}

async function detail(id: string, cookie = h.owner.cookie): Promise<AssetDetail> {
  const response = await send(h.t.app, "GET", `/api/assets/${id}`, { cookie });
  expect(response.status).toBe(200);
  return (await response.json()) as AssetDetail;
}

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

describe("an archived asset", () => {
  it("shows its Drive copy, with the path for the owner only", async () => {
    const seeded = await archived();
    const owner = await detail(seeded.assetId);
    expect(owner.status).toBe("archived");
    expect(owner.archive).toMatchObject({
      origin: "http://localhost:5173",
      available: true,
      unavailableReason: null,
      driveFileId: seeded.fileId,
      bytes: seeded.body.length,
      restore: null,
    });
    expect(owner.archive?.drivePath).toMatch(/^VPS Backups\/loomcast-localhost\/media\//);
    const admin = await detail(seeded.assetId, h.admin.cookie);
    expect(admin.archive).toMatchObject({ available: true, drivePath: null, driveFileId: null });
    // Its URL is no longer offered: the player must not get a broken link.
    const url = await send(h.t.app, "GET", `/api/assets/${seeded.assetId}/url`, {
      cookie: h.owner.cookie,
    });
    expect(url.status).toBe(409);
    expect(
      ((await url.json()) as { error: { details: { reason: string } } }).error.details,
    ).toEqual({ reason: "archived" });
  });

  it("is unavailable after a disconnect and when archived on another environment", async () => {
    const seeded = await archived();
    await send(h.t.app, "POST", "/api/drive/disconnect", { cookie: h.owner.cookie });
    expect((await detail(seeded.assetId)).archive).toMatchObject({
      available: false,
      unavailableReason: "not_connected",
    });
    const download = await send(h.t.app, "GET", `/api/assets/${seeded.assetId}/download`, {
      cookie: h.admin.cookie,
    });
    expect(download.status).toBe(409);
    expect(await errorCode(download)).toBe("archive_unavailable");

    await h.db
      .update(assetArchives)
      .set({ origin: "https://loomcast.prabhavalabs.com" })
      .where(eq(assetArchives.assetId, seeded.assetId));
    expect((await detail(seeded.assetId)).archive?.unavailableReason).toBe("other_environment");
    const restore = await send(h.t.app, "POST", `/api/assets/${seeded.assetId}/restore`, {
      cookie: h.owner.cookie,
    });
    expect(restore.status).toBe(409);
    expect(await errorCode(restore)).toBe("archive_unavailable");
  });
});

describe("download", () => {
  it("streams an archived file from Drive to any member, with HEAD and Range", async () => {
    const seeded = await archived();
    const head = await send(h.t.app, "HEAD", `/api/assets/${seeded.assetId}/download`, {
      cookie: h.admin.cookie,
    });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe(String(seeded.body.length));
    const before = h.google.calls.filter((call) => call.query.get("alt") === "media").length;
    expect(before).toBe(0);

    const response = await send(h.t.app, "GET", `/api/assets/${seeded.assetId}/download`, {
      cookie: h.admin.cookie,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain(
      'attachment; filename="morning-reel.mp4"',
    );
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(Buffer.from(await response.arrayBuffer()).equals(seeded.body)).toBe(true);

    const ranged = await send(h.t.app, "GET", `/api/assets/${seeded.assetId}/download`, {
      cookie: h.admin.cookie,
      headers: { range: "bytes=10-19" },
    });
    expect(ranged.status).toBe(206);
    expect(Buffer.from(await ranged.arrayBuffer()).equals(seeded.body.subarray(10, 20))).toBe(true);
  });

  it("redirects a ready asset to a presigned URL", async () => {
    const seeded = await seedPost(h);
    const response = await send(h.t.app, "GET", `/api/assets/${seeded.assetId}/download`, {
      cookie: h.admin.cookie,
    });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain(seeded.storageKey.split("/").at(-1));
  });

  it("says when the Drive file is gone", async () => {
    const seeded = await archived();
    h.google.files.delete(seeded.fileId);
    const head = await send(h.t.app, "HEAD", `/api/assets/${seeded.assetId}/download`, {
      cookie: h.owner.cookie,
    });
    expect(head.status).toBe(410);
  });
});

describe("restore", () => {
  it("puts the file back on the server and keeps the Drive copy", async () => {
    const seeded = await archived();
    const response = await send(h.t.app, "POST", `/api/assets/${seeded.assetId}/restore`, {
      cookie: h.admin.cookie,
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as AssetDetail).archive?.restore).toMatchObject({
      state: "queued",
    });
    const again = await send(h.t.app, "POST", `/api/assets/${seeded.assetId}/restore`, {
      cookie: h.owner.cookie,
    });
    expect(again.status).toBe(409);
    expect(await errorCode(again)).toBe("restore_in_progress");

    await h.drain();
    expect(await assetStatus(h, seeded.assetId)).toBe("ready");
    const stored = h.target.fake?.objects.get(`${h.target.config.bucket}/${seeded.storageKey}`);
    expect(stored?.body.equals(seeded.body)).toBe(true);
    expect(h.google.files.has(seeded.fileId)).toBe(true);
    const after = await detail(seeded.assetId);
    expect(after.archive).toMatchObject({ restore: null });
    expect(after.archive?.restoredAt).not.toBeNull();
  });

  it("refuses a file whose bytes differ from the original", async () => {
    const seeded = await archived();
    const file = h.google.files.get(seeded.fileId);
    if (file?.body) file.body = Buffer.concat([file.body.subarray(1), Buffer.from("x")]);
    await send(h.t.app, "POST", `/api/assets/${seeded.assetId}/restore`, {
      cookie: h.owner.cookie,
    });
    await h.drain();
    expect(await assetStatus(h, seeded.assetId)).toBe("archived");
    expect(hasObject(h, seeded.storageKey)).toBe(false);
    expect((await detail(seeded.assetId)).archive?.restore).toMatchObject({
      state: "failed",
      error: { code: "sha256_mismatch" },
    });
  });

  it("re-archives a restored file later by reusing its Drive copy", async () => {
    const seeded = await archived();
    await send(h.t.app, "POST", `/api/assets/${seeded.assetId}/restore`, {
      cookie: h.owner.cookie,
    });
    await h.drain();
    expect(await assetStatus(h, seeded.assetId)).toBe("ready");
    const uploads = () =>
      h.google.calls.filter((call) => call.method === "POST" && call.path.startsWith("/upload"))
        .length;
    const before = uploads();

    // Held for the policy's days after the restore.
    h.t.clock.advance(10 * DAY);
    await send(h.t.app, "POST", "/api/archive/runs", { cookie: h.owner.cookie, body: {} });
    await h.drain();
    expect(await assetStatus(h, seeded.assetId)).toBe("ready");

    h.t.clock.advance(25 * DAY);
    await send(h.t.app, "POST", "/api/archive/runs", { cookie: h.owner.cookie, body: {} });
    await h.drain();
    expect(await assetStatus(h, seeded.assetId)).toBe("archived");
    expect(uploads()).toBe(before);
    expect(hasObject(h, seeded.storageKey)).toBe(false);
  });
});

describe("discard", () => {
  it("is owner-only", async () => {
    const seeded = await archived();
    const response = await send(h.t.app, "POST", `/api/assets/${seeded.assetId}/discard`, {
      cookie: h.admin.cookie,
      body: { deleteFromDrive: false },
    });
    expect(response.status).toBe(403);
  });

  it("keeps the Drive file without the tick", async () => {
    const seeded = await archived();
    const response = await send(h.t.app, "POST", `/api/assets/${seeded.assetId}/discard`, {
      cookie: h.owner.cookie,
      body: { deleteFromDrive: false },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as AssetDetail;
    expect(body.status).toBe("discarded");
    expect(body.archive?.discardedAt).not.toBeNull();
    expect(body.archive?.driveDeletedAt).toBeNull();
    expect(h.google.files.has(seeded.fileId)).toBe(true);
  });

  it("deletes the Drive file with the tick, after checking it is in this folder", async () => {
    const seeded = await archived();
    const response = await send(h.t.app, "POST", `/api/content/${seeded.itemId}/discard-media`, {
      cookie: h.owner.cookie,
      body: { deleteFromDrive: true, confirm: "DELETE" },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: AssetDetail[] };
    expect(body.items.map((item) => [item.id, item.status])).toEqual([
      [seeded.assetId, "discarded"],
    ]);
    expect(body.items[0]?.archive?.driveDeletedAt).not.toBeNull();
    expect(h.google.files.has(seeded.fileId)).toBe(false);
  });

  it("refuses to delete a Drive file outside this environment's folder", async () => {
    const seeded = await archived();
    const file = h.google.files.get(seeded.fileId);
    if (file === undefined) throw new Error("no Drive file");
    file.parents = [h.google.strayFolder()];
    const deletesBefore = h.google.calls.filter((call) => call.method === "DELETE").length;
    const response = await send(h.t.app, "POST", `/api/assets/${seeded.assetId}/discard`, {
      cookie: h.owner.cookie,
      body: { deleteFromDrive: true },
    });
    expect(response.status).toBe(409);
    expect(await errorCode(response)).toBe("outside_root");
    expect(h.google.calls.filter((call) => call.method === "DELETE").length).toBe(deletesBefore);
    expect(h.google.files.has(seeded.fileId)).toBe(true);
    expect(await assetStatus(h, seeded.assetId)).toBe("archived");
  });

  it("refuses to delete from Drive when this environment has no connection", async () => {
    const seeded = await archived();
    await h.db
      .update(driveConnections)
      .set({ status: "disconnected", secretCiphertext: null, secretNonce: null, keyVersion: null });
    const response = await send(h.t.app, "POST", `/api/assets/${seeded.assetId}/discard`, {
      cookie: h.owner.cookie,
      body: { deleteFromDrive: true },
    });
    expect(response.status).toBe(409);
    expect(await errorCode(response)).toBe("archive_unavailable");
  });
});

describe("re-upload", () => {
  it("brings back an archived asset when its bytes are uploaded again", async () => {
    const seeded = await archived();
    const response = await send(h.t.app, "POST", "/api/assets/uploads", {
      cookie: h.owner.cookie,
      body: {
        workspaceId: h.workspaceId,
        itemId: seeded.itemId,
        kind: "render",
        filename: "morning-reel.mp4",
        mime: "video/mp4",
        bytes: seeded.body.length,
        sha256: (await detail(seeded.assetId)).sha256,
      },
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      asset: { id: string; status: string };
      upload: unknown;
    };
    expect(body.asset).toMatchObject({ id: seeded.assetId, status: "pending" });
    expect(body.upload).not.toBeNull();
  });
});
