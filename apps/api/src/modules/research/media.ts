import { createHash } from "node:crypto";
import type { ResearchMediaUsage, ResearchPlatform } from "@loomcast/contracts";
import {
  assets,
  type ResearchAccountRow,
  type ResearchVideoRow,
  researchAccounts,
  researchVideos,
} from "@loomcast/db";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import type { FetchLike } from "../../lib/meta-graph";
import { fetchPicture, PICTURE_HOSTS, pictureUrlOf } from "../../lib/pictures";
import type { AssetActor } from "../assets/service";
import type { MediaHook, ResearchContext } from "./context";
import { recordResearchEvent } from "./events";
import { postedOrSeen } from "./mappers";

// Thumbnails of research posts and profile pictures of research pages, kept in our own storage
// (asset kind `research_media`): the platforms hand out addresses that expire, and the web app's
// content security policy allows none of their hosts. Each image is downloaded once, small, and
// never a video. Where the address comes from:
//
// - a listing: Instagram's official API (`thumbnail_url`, `media_url`, `profile_picture_url`), and
//   `cm` listings that carry `thumbnailUrl` and `avatarUrl`;
// - YouTube: the video's fixed thumbnail address, and the channel page's `og:image`;
// - TikTok: the public oEmbed of the post, and the profile page's avatar;
// - Threads and Instagram without the official API: the profile page's `og:image`, when it has one.
//
// X and Facebook give neither without a listing that carries them; those posts show the extraction
// cover when there is one, and pages their initials. Work runs right after a listing for its page
// and every five minutes as a backfill (`research.media`), paced per host.

export const RESEARCH_MEDIA_LIMITS = {
  /** Largest thumbnail kept, in bytes (the asset kind allows 512 KiB). */
  thumbnailBytes: 480 * 1024,
  /** Largest profile picture kept. */
  avatarBytes: 480 * 1024,
  /** Largest profile page read for its picture. */
  pageBytes: 1_500_000,
  /** Posts one sweep fetches, over every workspace. */
  postsPerSweep: 60,
  /** Posts fetched right after one listing; the sweep takes the rest. */
  postsPerListing: 40,
  /** Pages whose picture one sweep looks for. */
  avatarsPerSweep: 10,
  /** Tries before a thumbnail is given up on; a new address from a listing starts again. */
  attempts: 3,
  /** Least time between two requests to one host. */
  hostGapMs: 400,
  timeoutMs: 8_000,
  /** A stored picture is looked for again after this many days (profile pictures change). */
  avatarRefreshDays: 30,
  /** A page without a picture is looked for again after this many days. */
  avatarRetryDays: 3,
} as const;

/** Image hosts thumbnails and pictures may come from: the platforms' own. */
export const RESEARCH_MEDIA_HOSTS = [
  ...PICTURE_HOSTS,
  "ytimg.com",
  "ggpht.com",
  "googleusercontent.com",
  "tiktokcdn.com",
  "tiktokcdn-us.com",
  "tiktokcdn-eu.com",
  "ibyteimg.com",
] as const;

/** Pages read for a picture or a post's oEmbed; nothing else is ever fetched as text. */
const TEXT_HOSTS = ["www.youtube.com", "www.tiktok.com", "www.threads.net", "www.instagram.com"];

/** Waits between tries of a thumbnail: none, then 10 minutes, then 2 hours. */
const RETRY_AFTER_MS = [0, 10 * 60_000, 2 * 60 * 60_000] as const;
const DAY_MS = 24 * 60 * 60_000;

const USER_AGENT = "Mozilla/5.0 (compatible; LoomcastResearch/1.0)";

export interface MediaRun {
  stored: number;
  failed: number;
  avatars: number;
}

export interface MediaService {
  /** Fetches the pending thumbnails of one page's posts and its picture (after a listing). */
  runPage(pageId: string, avatarUrl?: string | null): Promise<MediaRun>;
  /**
   * The backfill (`research.media`): pending thumbnails, newest posts first, and pictures of
   * pages without one, for one workspace or all; records `thumbnails_backfilled` per workspace.
   */
  sweep(input?: { workspaceId?: string | undefined }): Promise<MediaRun>;
  usage(executor: Executor, workspaceId: string): Promise<ResearchMediaUsage>;
  hook: MediaHook;
}

/** The image type of `bytes` from its first bytes, or null for anything but JPEG, PNG and WebP. */
export function sniffImage(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

const EXTENSION = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;

/** A YouTube video's fixed thumbnail address (480 × 360), from its id. */
export function youtubeThumbnailUrl(videoId: string): string | null {
  return /^[A-Za-z0-9_-]{6,20}$/.test(videoId)
    ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
    : null;
}

/** `og:image` of an HTML page, unescaped. */
export function ogImage(html: string): string | null {
  const match =
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html) ??
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html);
  return match?.[1] === undefined ? null : match[1].replace(/&amp;/g, "&");
}

/** The avatar a TikTok profile page carries in its data, unescaped. */
export function tiktokAvatar(html: string): string | null {
  const match = /"avatar(?:Larger|Medium)":"(https:[^"]+)"/.exec(html);
  if (match?.[1] === undefined) return null;
  return match[1]
    .replace(/\\u002F/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/\\u0026/gi, "&");
}

/** The profile page a platform shows the picture on, for platforms whose page has one. */
function profilePageUrl(platform: ResearchPlatform, handle: string): string | null {
  const safe = encodeURIComponent(handle);
  switch (platform) {
    case "youtube":
      return `https://www.youtube.com/@${safe}`;
    case "tiktok":
      return `https://www.tiktok.com/@${safe}`;
    case "threads":
      return `https://www.threads.net/@${safe}`;
    case "instagram":
      return `https://www.instagram.com/${safe}/`;
    default:
      return null;
  }
}

export async function mediaUsage(
  executor: Executor,
  workspaceId: string,
): Promise<ResearchMediaUsage> {
  const [counts] = await executor
    .select({
      stored:
        sql<number>`count(*) filter (where ${researchVideos.thumbnailStatus} = 'stored')`.mapWith(
          Number,
        ),
      pending:
        sql<number>`count(*) filter (where ${researchVideos.thumbnailStatus} = 'pending')`.mapWith(
          Number,
        ),
      missing:
        sql<number>`count(*) filter (where ${researchVideos.thumbnailStatus} in ('failed', 'unavailable'))`.mapWith(
          Number,
        ),
    })
    .from(researchVideos)
    .where(eq(researchVideos.workspaceId, workspaceId));
  const [avatars] = await executor
    .select({ total: sql<number>`count(*)`.mapWith(Number) })
    .from(researchAccounts)
    .where(
      and(eq(researchAccounts.workspaceId, workspaceId), isNotNull(researchAccounts.avatarAssetId)),
    );
  const [bytes] = await executor
    .select({ total: sql<number>`coalesce(sum(${assets.bytes}), 0)`.mapWith(Number) })
    .from(assets)
    .where(
      and(
        eq(assets.workspaceId, workspaceId),
        eq(assets.kind, "research_media"),
        eq(assets.status, "ready"),
      ),
    );
  return {
    thumbnailsStored: counts?.stored ?? 0,
    thumbnailsPending: counts?.pending ?? 0,
    thumbnailsMissing: counts?.missing ?? 0,
    avatarsStored: avatars?.total ?? 0,
    bytes: bytes?.total ?? 0,
  };
}

export function createMediaService(
  ctx: ResearchContext,
  announce: {
    posts(executor: Executor, ids: readonly string[]): Promise<void>;
    pages(executor: Executor, ids: readonly string[]): Promise<void>;
  },
): MediaService {
  const { db, clock } = ctx;
  const platformFetch: FetchLike =
    ctx.deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const pause = ctx.deps.pause ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const lastHit = new Map<string, number>();
  const busyPages = new Set<string>();

  /** Waits until `url`'s host may be asked again. */
  async function paced(url: string) {
    let host: string;
    try {
      host = new URL(url).hostname;
    } catch {
      return;
    }
    const wait = (lastHit.get(host) ?? 0) + RESEARCH_MEDIA_LIMITS.hostGapMs - Date.now();
    if (wait > 0) await pause(wait);
    lastHit.set(host, Date.now());
  }

  /** A page or oEmbed answer as text, from the allowed hosts only and never through a redirect. */
  async function fetchText(url: string, maxBytes: number): Promise<string | null> {
    if (pictureUrlOf(url, TEXT_HOSTS) === undefined) return null;
    await paced(url);
    try {
      const response = await platformFetch(url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(RESEARCH_MEDIA_LIMITS.timeoutMs),
        headers: { "user-agent": USER_AGENT, accept: "text/html,application/json" },
      });
      if (!response.ok || response.body === null) {
        await response.body?.cancel();
        return null;
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        chunks.push(value);
        if (size >= maxBytes) {
          await reader.cancel();
          break;
        }
      }
      return Buffer.concat(chunks).toString("utf8");
    } catch {
      return null;
    }
  }

  async function fetchImage(url: string, maxBytes: number) {
    await paced(url);
    const picture = await fetchPicture(url, {
      fetch: platformFetch,
      hosts: RESEARCH_MEDIA_HOSTS,
      maxBytes,
    });
    if (picture === null) return null;
    const mime = sniffImage(picture.body);
    return mime === null ? null : { body: picture.body, mime };
  }

  /** Stores `body` as a workspace-level `research_media` asset; its id, or null without storage. */
  async function storeImage(
    workspaceId: string,
    name: string,
    image: { body: Uint8Array; mime: "image/jpeg" | "image/png" | "image/webp" },
  ): Promise<string | null> {
    const workspace = await ctx.workspace(db, workspaceId);
    if (workspace === null || workspace.archived) return null;
    const actor: AssetActor = {
      kind: "user",
      id: workspace.createdBy,
      userId: workspace.createdBy,
    };
    const sha256 = createHash("sha256").update(image.body).digest("hex");
    try {
      const { asset, upload } = await ctx.deps.assets.createUpload(
        {
          workspaceId,
          kind: "research_media",
          filename: `${name}.${EXTENSION[image.mime]}`,
          mime: image.mime,
          bytes: image.body.byteLength,
          sha256,
        },
        actor,
      );
      if (upload === null && asset.status === "ready") return asset.id;
      if (upload !== null) {
        const put = await globalThis.fetch(upload.url, {
          method: upload.method,
          headers: upload.headers,
          body: image.body,
        });
        if (!put.ok) return null;
      }
      const finalized = await ctx.deps.assets.finalize(asset.id, {}, actor);
      return finalized?.status === "ready" ? finalized.id : null;
    } catch (error) {
      ctx.logger.debug({ err: error, workspaceId }, "research media not stored");
      return null;
    }
  }

  /** Where a post's thumbnail can be read: the listing's address, else one the platform derives. */
  async function thumbnailSource(post: ResearchVideoRow): Promise<string | null> {
    if (post.thumbnailSourceUrl !== null) return post.thumbnailSourceUrl;
    if (post.platform === "youtube") return youtubeThumbnailUrl(post.externalId);
    if (post.platform === "tiktok" && post.url !== null) {
      const text = await fetchText(
        `https://www.tiktok.com/oembed?url=${encodeURIComponent(post.url)}`,
        64 * 1024,
      );
      if (text === null) return null;
      try {
        const body = JSON.parse(text) as { thumbnail_url?: unknown };
        return typeof body.thumbnail_url === "string" ? body.thumbnail_url : null;
      } catch {
        return null;
      }
    }
    return null;
  }

  /** Whether a post without a listed address can have its thumbnail found at all. */
  const derivable = (post: ResearchVideoRow) =>
    post.platform === "youtube" || (post.platform === "tiktok" && post.url !== null);

  /** Fetches and stores one post's thumbnail; answers whether it is stored now. */
  async function fetchThumbnail(post: ResearchVideoRow): Promise<"stored" | "failed" | "later"> {
    const now = clock.now();
    if (post.thumbnailSourceUrl === null && !derivable(post)) {
      // Nothing to fetch until a listing carries an address (a new one makes it pending again).
      await db
        .update(researchVideos)
        .set({ thumbnailStatus: "unavailable", thumbnailCheckedAt: now })
        .where(and(eq(researchVideos.id, post.id), eq(researchVideos.thumbnailStatus, "pending")));
      return "failed";
    }
    const source = await thumbnailSource(post);
    const image =
      source === null ? null : await fetchImage(source, RESEARCH_MEDIA_LIMITS.thumbnailBytes);
    const assetId =
      image === null ? null : await storeImage(post.workspaceId, `thumb-${post.id}`, image);
    if (assetId === null) {
      // Storage refused or is missing: try again later without counting it against the post.
      if (image !== null) return "later";
      const attempts = post.thumbnailAttempts + 1;
      const done = attempts >= RESEARCH_MEDIA_LIMITS.attempts;
      await db
        .update(researchVideos)
        .set({
          thumbnailAttempts: attempts,
          thumbnailCheckedAt: now,
          ...(done ? { thumbnailStatus: "failed" as const, thumbnailSourceUrl: null } : {}),
        })
        .where(and(eq(researchVideos.id, post.id), eq(researchVideos.thumbnailStatus, "pending")));
      return done ? "failed" : "later";
    }
    await db.transaction(async (tx) => {
      await tx
        .update(researchVideos)
        .set({
          thumbnailAssetId: assetId,
          thumbnailStatus: "stored",
          thumbnailSourceUrl: null,
          thumbnailCheckedAt: now,
        })
        .where(eq(researchVideos.id, post.id));
      await announce.posts(tx, [post.id]);
    });
    return "stored";
  }

  /** Looks for a page's picture; answers whether one was stored. */
  async function fetchAvatar(page: ResearchAccountRow, listed: string | null): Promise<boolean> {
    const now = clock.now();
    let source = listed;
    if (source === null) {
      const pageUrl = profilePageUrl(page.platform, page.handle);
      const html =
        pageUrl === null ? null : await fetchText(pageUrl, RESEARCH_MEDIA_LIMITS.pageBytes);
      if (html !== null) {
        source = page.platform === "tiktok" ? (tiktokAvatar(html) ?? ogImage(html)) : ogImage(html);
      }
    }
    const image =
      source === null ? null : await fetchImage(source, RESEARCH_MEDIA_LIMITS.avatarBytes);
    const assetId =
      image === null ? null : await storeImage(page.workspaceId, `avatar-${page.id}`, image);
    await db.transaction(async (tx) => {
      await tx
        .update(researchAccounts)
        .set({
          avatarCheckedAt: now,
          ...(assetId === null ? {} : { avatarAssetId: assetId }),
        })
        .where(eq(researchAccounts.id, page.id));
      if (assetId !== null && assetId !== page.avatarAssetId) {
        await announce.pages(tx, [page.id]);
      }
    });
    return assetId !== null;
  }

  /** Pending posts whose turn has come, newest first, those with a listed address before others. */
  function duePosts(filter: SQL | undefined, limit: number) {
    const now = clock.now().getTime();
    const due = or(
      isNull(researchVideos.thumbnailCheckedAt),
      ...RETRY_AFTER_MS.map((wait, attempts) =>
        and(
          eq(researchVideos.thumbnailAttempts, attempts),
          lt(researchVideos.thumbnailCheckedAt, new Date(now - wait)),
        ),
      ),
    );
    return db
      .select()
      .from(researchVideos)
      .where(and(eq(researchVideos.thumbnailStatus, "pending"), due, filter))
      .orderBy(
        sql`(${researchVideos.thumbnailSourceUrl} is null)`,
        desc(postedOrSeen),
        asc(researchVideos.id),
      )
      .limit(limit);
  }

  async function runPosts(posts: readonly ResearchVideoRow[], run: MediaRun) {
    for (const post of posts) {
      const outcome = await fetchThumbnail(post);
      if (outcome === "stored") run.stored += 1;
      else if (outcome === "failed") run.failed += 1;
    }
  }

  const enabled = ctx.deps.media === true;

  async function runPage(pageId: string, avatarUrl: string | null = null): Promise<MediaRun> {
    const run: MediaRun = { stored: 0, failed: 0, avatars: 0 };
    if (!enabled || busyPages.has(pageId)) return run;
    busyPages.add(pageId);
    try {
      const [page] = await db
        .select()
        .from(researchAccounts)
        .where(eq(researchAccounts.id, pageId));
      if (page === undefined) return run;
      const workspace = await ctx.workspace(db, page.workspaceId);
      if (workspace === null || workspace.archived) return run;
      const stale =
        page.avatarCheckedAt === null ||
        page.avatarCheckedAt.getTime() <
          clock.now().getTime() -
            (page.avatarAssetId === null
              ? RESEARCH_MEDIA_LIMITS.avatarRetryDays
              : RESEARCH_MEDIA_LIMITS.avatarRefreshDays) *
              DAY_MS;
      if (avatarUrl !== null || stale) {
        if (await fetchAvatar(page, avatarUrl)) run.avatars += 1;
      }
      await runPosts(
        await duePosts(
          eq(researchVideos.accountId, page.id),
          RESEARCH_MEDIA_LIMITS.postsPerListing,
        ),
        run,
      );
      return run;
    } finally {
      busyPages.delete(pageId);
    }
  }

  async function remaining(workspaceId: string): Promise<number> {
    const [row] = await db
      .select({ total: sql<number>`count(*)`.mapWith(Number) })
      .from(researchVideos)
      .where(
        and(
          eq(researchVideos.workspaceId, workspaceId),
          eq(researchVideos.thumbnailStatus, "pending"),
        ),
      );
    return row?.total ?? 0;
  }

  async function sweepWorkspace(workspaceId: string, budget: number): Promise<MediaRun> {
    const run: MediaRun = { stored: 0, failed: 0, avatars: 0 };
    const workspace = await ctx.workspace(db, workspaceId);
    if (workspace === null || workspace.archived) return run;
    const now = clock.now().getTime();
    const pages = await db
      .select()
      .from(researchAccounts)
      .where(
        and(
          eq(researchAccounts.workspaceId, workspaceId),
          inArray(researchAccounts.status, ["active", "paused", "suggested"]),
          or(
            isNull(researchAccounts.avatarCheckedAt),
            and(
              isNull(researchAccounts.avatarAssetId),
              lt(
                researchAccounts.avatarCheckedAt,
                new Date(now - RESEARCH_MEDIA_LIMITS.avatarRetryDays * DAY_MS),
              ),
            ),
            and(
              isNotNull(researchAccounts.avatarAssetId),
              lt(
                researchAccounts.avatarCheckedAt,
                new Date(now - RESEARCH_MEDIA_LIMITS.avatarRefreshDays * DAY_MS),
              ),
            ),
          ),
        ),
      )
      .orderBy(asc(researchAccounts.avatarCheckedAt), asc(researchAccounts.id))
      .limit(RESEARCH_MEDIA_LIMITS.avatarsPerSweep);
    for (const page of pages) {
      if (busyPages.has(page.id)) continue;
      if (await fetchAvatar(page, null)) run.avatars += 1;
    }
    await runPosts(await duePosts(eq(researchVideos.workspaceId, workspaceId), budget), run);
    if (run.stored + run.failed + run.avatars > 0) {
      await recordResearchEvent(ctx, db, {
        workspaceId,
        kind: "thumbnails_backfilled",
        data: { ...run, remaining: await remaining(workspaceId) },
      });
    }
    return run;
  }

  return {
    runPage,

    async sweep(input = {}) {
      const total: MediaRun = { stored: 0, failed: 0, avatars: 0 };
      if (!enabled) return total;
      const workspaceIds =
        input.workspaceId !== undefined
          ? [input.workspaceId]
          : (
              await db
                .selectDistinct({ id: researchAccounts.workspaceId })
                .from(researchAccounts)
                .where(inArray(researchAccounts.status, ["active", "paused", "suggested"]))
            ).map((row) => row.id);
      let budget: number = RESEARCH_MEDIA_LIMITS.postsPerSweep;
      for (const workspaceId of workspaceIds) {
        if (budget <= 0) break;
        const run = await sweepWorkspace(workspaceId, budget);
        budget -= run.stored + run.failed;
        total.stored += run.stored;
        total.failed += run.failed;
        total.avatars += run.avatars;
      }
      return total;
    },

    usage: mediaUsage,

    hook: {
      afterListing(executor, pageId, avatarUrl) {
        if (!enabled) return;
        ctx.defer(executor, `research media ${pageId}`, () => runPage(pageId, avatarUrl));
      },
    },
  };
}
