import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import type { ArchiveUsageRow } from "@loomcast/db";
import { describe, expect, it } from "vitest";
import {
  chosenGroups,
  classify,
  createDriveClient,
  DriveApiError,
  nextArchiveRunAt,
  thumbnailSeekSeconds,
} from "../src/modules/archive";

const DAY = 24 * 60 * 60_000;
const NOW = new Date("2026-11-20T05:00:00.000Z");
const policy = { now: NOW, afterDays: 30, minBytes: 1_000_000, workspaceIds: null };

function usage(overrides: Partial<ArchiveUsageRow> = {}): ArchiveUsageRow {
  const id = overrides.id ?? `asset-${randomBytes(4).toString("hex")}`;
  return {
    id,
    workspaceId: "ws-1",
    itemId: `item-${id}`,
    kind: "render",
    status: "ready",
    storageKey: `key-${id}`,
    filename: "reel.mp4",
    mime: "video/mp4",
    bytes: 2_000_000,
    sha256: "a".repeat(64),
    durationMs: 30_000,
    used: 1,
    published: 1,
    kept: 0,
    open: 0,
    lastPublishedAt: new Date(NOW.getTime() - 40 * DAY),
    lastScheduledAt: new Date(NOW.getTime() - 40 * DAY),
    itemHasOpenPost: false,
    restoredAt: null,
    ...overrides,
  };
}

describe("classify", () => {
  it("takes published media old enough, oldest first", () => {
    const older = usage({
      lastPublishedAt: new Date(NOW.getTime() - 90 * DAY),
      lastScheduledAt: new Date(NOW.getTime() - 90 * DAY),
    });
    const newer = usage();
    const { eligible, kept } = classify([newer, older], policy);
    expect(eligible.map((group) => group.primary.id)).toEqual([older.id, newer.id]);
    expect(kept).toEqual([]);
  });

  it("counts a post that published after retries as published", () => {
    // Its status is `published`, so used === published.
    expect(classify([usage({ used: 1, published: 1 })], policy).eligible).toHaveLength(1);
  });

  it("keeps media of failed, missed and cancelled posts whatever their age", () => {
    const failed = usage({ published: 0, kept: 1, lastPublishedAt: null });
    const mixed = usage({ used: 2, published: 1, kept: 1 });
    const ancient = usage({
      published: 0,
      kept: 1,
      lastPublishedAt: null,
      lastScheduledAt: new Date(NOW.getTime() - 1000 * DAY),
    });
    const { eligible, kept } = classify([failed, mixed, ancient], policy);
    expect(eligible).toEqual([]);
    expect(kept.map((row) => row.id).sort()).toEqual([failed.id, mixed.id, ancient.id].sort());
  });

  it("leaves recent, unused, waiting, small and freshly restored media alone", () => {
    const rows = [
      usage({ lastPublishedAt: new Date(NOW.getTime() - 10 * DAY) }),
      usage({ used: 0, published: 0, lastPublishedAt: null }),
      usage({ open: 1, used: 2 }),
      usage({ itemHasOpenPost: true }),
      usage({ bytes: 999_999 }),
      usage({ restoredAt: new Date(NOW.getTime() - 5 * DAY) }),
    ];
    const { eligible, kept } = classify(rows, policy);
    expect(eligible).toEqual([]);
    expect(kept).toEqual([]);
  });

  it("moves a shared object only when every asset sharing it agrees", () => {
    const render = usage({ storageKey: "shared" });
    const studio = usage({
      storageKey: "shared",
      kind: "studio",
      itemId: null,
      used: 0,
      published: 0,
    });
    expect(classify([render, studio], policy).eligible[0]?.members).toHaveLength(2);

    const other = usage({ storageKey: "shared", published: 0, kept: 1, lastPublishedAt: null });
    const blocked = classify([render, studio, other], policy);
    expect(blocked.eligible).toEqual([]);
    expect(blocked.kept.map((row) => row.id)).toEqual([other.id]);

    const unusedMedia = usage({ storageKey: "shared", kind: "media", used: 0, published: 0 });
    expect(classify([render, unusedMedia], policy).eligible).toEqual([]);
  });

  it("follows the workspace filter", () => {
    const row = usage();
    expect(classify([row], { ...policy, workspaceIds: ["ws-2"] }).eligible).toEqual([]);
    expect(classify([row], { ...policy, workspaceIds: ["ws-1"] }).eligible).toHaveLength(1);
  });

  it("archives chosen kept media only when nothing waits on its object", () => {
    const failed = usage({ published: 0, kept: 1 });
    const waiting = usage({ published: 0, kept: 1, itemHasOpenPost: true });
    const { groups, refused } = chosenGroups([failed, waiting], [failed.id, waiting.id, "gone"]);
    expect(groups.map((group) => group.primary.id)).toEqual([failed.id]);
    expect(refused.map((entry) => [entry.assetId, entry.code])).toEqual([
      [waiting.id, "in_use"],
      ["gone", "not_ready"],
    ]);
  });
});

describe("schedule and thumbnails", () => {
  it("runs today at the UTC hour when it is ahead, else tomorrow", () => {
    const morning = new Date("2026-11-20T01:00:00.000Z");
    expect(nextArchiveRunAt(morning, 3, false).toISOString()).toBe("2026-11-20T03:00:00.000Z");
    expect(nextArchiveRunAt(morning, 3, true).toISOString()).toBe("2026-11-21T03:00:00.000Z");
    expect(nextArchiveRunAt(NOW, 3, false).toISOString()).toBe("2026-11-21T03:00:00.000Z");
  });

  it("takes the frame 1 s in, or at the middle of a short clip", () => {
    expect(thumbnailSeekSeconds(30_000)).toBe(1);
    expect(thumbnailSeekSeconds(null)).toBe(1);
    expect(thumbnailSeekSeconds(1_200)).toBeCloseTo(0.6);
  });
});

describe("drive client", () => {
  type Handler = (url: string, init: RequestInit) => Response;

  function fakeFetch(handlers: Handler[]) {
    const seen: { url: string; init: RequestInit }[] = [];
    let index = 0;
    const fetch = async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      const handler = handlers[Math.min(index, handlers.length - 1)];
      index += 1;
      if (handler === undefined) throw new Error("no handler");
      return handler(url, init);
    };
    return { fetch, seen };
  }

  it("retries 429 and 5xx with backoff, then gives up", async () => {
    const ok = () => Response.json({ storageQuota: { limit: "10", usage: "4" } });
    const busy = () => new Response("{}", { status: 503 });
    const limited = () =>
      Response.json(
        { error: { errors: [{ reason: "rateLimitExceeded" }], message: "slow down" } },
        { status: 403 },
      );
    const { fetch, seen } = fakeFetch([busy, limited, ok]);
    const client = createDriveClient({ fetch, retryDelayMs: 1 });
    expect(await client.quota("token")).toEqual({ limitBytes: 10, usageBytes: 4 });
    expect(seen).toHaveLength(3);

    const down = fakeFetch([busy]);
    const failing = createDriveClient({ fetch: down.fetch, retryDelayMs: 1, maxAttempts: 3 });
    await expect(failing.quota("token")).rejects.toMatchObject({ code: "drive_unavailable" });
    expect(down.seen).toHaveLength(3);
  });

  it("names a full Drive and a revoked grant, without the token", async () => {
    const full = fakeFetch([
      () =>
        Response.json(
          { error: { errors: [{ reason: "storageQuotaExceeded" }], message: "full" } },
          { status: 403 },
        ),
    ]);
    const error = await createDriveClient({ fetch: full.fetch })
      .createFolder("secret-token-value", "x", "root")
      .catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(DriveApiError);
    expect((error as DriveApiError).code).toBe("drive_quota");
    expect(String((error as Error).message)).not.toContain("secret-token-value");

    const revoked = fakeFetch([() => Response.json({ error: "invalid_grant" }, { status: 400 })]);
    await expect(
      createDriveClient({ fetch: revoked.fetch }).refreshAccessToken({
        clientId: "c",
        clientSecret: "s",
        refreshToken: "r",
      }),
    ).rejects.toMatchObject({ code: "invalid_grant" });
  });

  it("uploads in chunks and resumes from what Drive holds after a failure", async () => {
    const body = randomBytes(600 * 1024);
    const received: Buffer[] = [];
    let failedOnce = false;
    let held = 0;
    const fetch = async (_url: string, init: RequestInit) => {
      if (init.method === "POST") {
        return new Response("{}", { status: 200, headers: { location: "https://upload.test/s" } });
      }
      const range = String((init.headers as Record<string, string>)["content-range"]);
      if (range.startsWith("bytes */")) {
        return new Response(null, { status: 308, headers: { range: `bytes=0-${held - 1}` } });
      }
      const chunk = Buffer.from(init.body as Uint8Array);
      if (!failedOnce && held > 0) {
        // Drive keeps half the chunk, then the connection drops.
        failedOnce = true;
        const half = chunk.subarray(0, chunk.length / 2);
        received.push(half);
        held += half.length;
        return new Response("{}", { status: 503 });
      }
      const start = Number(/bytes (\d+)-/.exec(range)?.[1]);
      expect(start).toBe(held);
      received.push(chunk);
      held += chunk.length;
      return held < body.length
        ? new Response(null, { status: 308, headers: { range: `bytes=0-${held - 1}` } })
        : Response.json({ id: "file-1" });
    };
    const client = createDriveClient({ fetch, retryDelayMs: 1 });
    const result = await client.upload("token", {
      name: "reel.mp4",
      parentId: "folder",
      mime: "video/mp4",
      size: body.length,
      stream: Readable.from([body.subarray(0, 100_000), body.subarray(100_000)]),
      chunkBytes: 256 * 1024,
    });
    expect(result.id).toBe("file-1");
    expect(result.md5).toBe(createHash("md5").update(body).digest("hex"));
    expect(Buffer.concat(received).equals(body)).toBe(true);
  });
});
