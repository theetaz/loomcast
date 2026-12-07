import { researchAccounts, researchTasks, researchVideos } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createS3Storage } from "../src/lib/storage/s3";
import {
  ogImage,
  sniffImage,
  tiktokAvatar,
  youtubeThumbnailUrl,
} from "../src/modules/research/media";
import { jobToken, type ResearchHarness, researchHarness, tiktokListing } from "./research-support";
import { fakeStorageTarget, type StorageTarget } from "./storage-support";

// Thumbnails and profile pictures: fetched once from the platforms (a fake here) and kept in our
// own storage (a fake S3), never hotlinked.

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 3]);
const AVATAR = "https://p16-sign-va.tiktokcdn.com/avatar/abc~c5_720x720.jpeg";
const COVER = "https://p16-sign-va.tiktokcdn.com/obj/cover.jpeg";

let testDb: TestDb;
let target: StorageTarget;

beforeAll(async () => {
  testDb = await createTestDb();
  target = await fakeStorageTarget();
});

afterAll(async () => {
  await target.close();
  await testDb.drop();
});

/** A fake of the platforms: what was asked, and an answer per address. */
function platforms(answers: { cover?: boolean; profile?: boolean } = {}) {
  const asked: string[] = [];
  const fetch = async (input: string): Promise<Response> => {
    asked.push(input);
    const url = new URL(input);
    if (url.hostname === "www.tiktok.com" && url.pathname === "/oembed") {
      return answers.cover === false
        ? new Response("nope", { status: 404 })
        : Response.json({ thumbnail_url: COVER });
    }
    if (url.hostname === "www.tiktok.com") {
      return answers.profile === false
        ? new Response("nope", { status: 404 })
        : new Response(`<script>{"avatarLarger":"${AVATAR.replace(/\//g, "\\u002F")}"}</script>`, {
            headers: { "content-type": "text/html" },
          });
    }
    if (url.hostname.endsWith("tiktokcdn.com")) {
      return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
    }
    return new Response("not found", { status: 404 });
  };
  return { asked, fetch };
}

async function harness(fake: ReturnType<typeof platforms>, media = true) {
  return researchHarness(testDb.db, {
    storage: createS3Storage(target.config),
    overrides: { media, fetch: fake.fetch, pause: async () => {} },
  });
}

/** Adds a page and stores its first listing, as a studio Mac sends it. */
async function listedPage(h: ResearchHarness, handle: string, count = 3) {
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  if (added === null) throw new Error("no page");
  const [task] = await testDb.db
    .select()
    .from(researchTasks)
    .where(eq(researchTasks.accountId, added.page.id));
  if (task === undefined) throw new Error("no listing task");
  await h.research.ingest.listing(
    task.id,
    tiktokListing(count, { handle }),
    jobToken(h.userId, task.jobId),
  );
  await h.research.idle();
  return added.page;
}

describe("after a listing", () => {
  it("stores each post's thumbnail and the page's picture, and signs our own copies", async () => {
    const fake = platforms();
    const h = await harness(fake);
    const page = await listedPage(h, "with.media");

    const posts = await h.research.posts.page(h.workspaceId, { pageId: page.id });
    expect(posts?.items).toHaveLength(3);
    for (const post of posts?.items ?? []) {
      expect(post.thumbnailStatus).toBe("stored");
      expect(post.thumbnailUrl).toContain(target.config.endpoint);
      expect(post.thumbnailUrl).not.toContain("tiktokcdn");
    }
    const stored = await h.research.pages.get(page.id);
    expect(stored?.avatarUrl).toContain(target.config.endpoint);
    // The same bytes are one asset: three thumbnails and the picture share it.
    const usage = await h.research.usage.get(h.workspaceId);
    expect(usage?.media).toMatchObject({
      thumbnailsStored: 3,
      thumbnailsPending: 0,
      avatarsStored: 1,
    });
    // Nothing but images and the two text pages was ever asked for.
    expect(fake.asked.every((url) => !url.includes("/video/") || url.includes("oembed"))).toBe(
      true,
    );
  });

  it("does nothing without storage", async () => {
    const fake = platforms();
    const h = await harness(fake, false);
    const page = await listedPage(h, "no.storage");
    expect(fake.asked).toEqual([]);
    const posts = await h.research.posts.page(h.workspaceId, { pageId: page.id });
    expect(posts?.items.map((post) => post.thumbnailStatus)).toEqual([
      "pending",
      "pending",
      "pending",
    ]);
    expect(posts?.items.every((post) => post.thumbnailUrl === null)).toBe(true);
  });
});

describe("the backfill", () => {
  it("tries a missing thumbnail three times, then gives up, and records its progress", async () => {
    const fake = platforms({ cover: false, profile: false });
    const h = await harness(fake);
    const page = await listedPage(h, "no.covers", 1);
    for (let run = 0; run < 3; run += 1) {
      h.clock.advance(3 * 60 * 60_000);
      await h.research.media.sweep({ workspaceId: h.workspaceId });
      await h.research.idle();
    }
    const [post] = await testDb.db
      .select()
      .from(researchVideos)
      .where(eq(researchVideos.accountId, page.id));
    expect(post).toMatchObject({ thumbnailStatus: "failed", thumbnailAttempts: 3 });
    const [account] = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, page.id));
    expect(account?.avatarAssetId).toBeNull();
    expect(account?.avatarCheckedAt).not.toBeNull();
    const feed = await h.research.events(h.workspaceId, { groups: ["media"] });
    expect(feed?.items[0]?.data).toMatchObject({ stored: 0, failed: 1, remaining: 0 });
  });

  it("marks posts no address is known for as unavailable", async () => {
    const fake = platforms();
    const h = await harness(fake);
    const page = await listedPage(h, "x.like", 1);
    // As if the platform gave no thumbnail and none can be derived (X, Facebook).
    await testDb.db
      .update(researchVideos)
      .set({
        platform: "x",
        thumbnailStatus: "pending",
        thumbnailAssetId: null,
        thumbnailCheckedAt: null,
      })
      .where(eq(researchVideos.accountId, page.id));
    await h.research.media.sweep({ workspaceId: h.workspaceId });
    const [post] = await testDb.db
      .select()
      .from(researchVideos)
      .where(eq(researchVideos.accountId, page.id));
    expect(post?.thumbnailStatus).toBe("unavailable");
  });
});

describe("reading the platforms' pages", () => {
  it("finds pictures and thumbnails", () => {
    expect(ogImage('<meta property="og:image" content="https://a.ggpht.com/x?a=1&amp;b=2">')).toBe(
      "https://a.ggpht.com/x?a=1&b=2",
    );
    expect(ogImage('<meta content="https://b/y.jpg" property="og:image" />')).toBe(
      "https://b/y.jpg",
    );
    expect(ogImage("<html></html>")).toBeNull();
    expect(
      tiktokAvatar('"avatarMedium":"https:\\u002F\\u002Fp16.tiktokcdn.com\\u002Fa.jpeg"'),
    ).toBe("https://p16.tiktokcdn.com/a.jpeg");
    expect(youtubeThumbnailUrl("dQw4w9WgXcQ")).toBe(
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    );
    expect(youtubeThumbnailUrl("../etc")).toBeNull();
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("<html>"))).toBeNull();
  });
});
