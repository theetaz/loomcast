import {
  LISTING_LIMITS,
  type ListedPost,
  type ProfileListing,
  ProfileListingSchema,
  RESEARCH_BREAKOUT_OUTLIER,
  type RESEARCH_LISTING_PURPOSES,
  RESEARCH_MEDIAN_VIDEOS,
  type ResearchListSource,
  type ResearchVideoSource,
} from "@loomcast/contracts";
import { type ResearchAccountRow, researchAccounts, researchVideos } from "@loomcast/db";
import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { conflict, validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";
import { pictureUrlOf } from "../../lib/pictures";
import type { ResearchContext } from "./context";
import { eventCaption, recordResearchEvent } from "./events";
import { median } from "./math";
import { RESEARCH_MEDIA_HOSTS } from "./media";
import { plannedRefreshAt } from "./pages";
import { recomputePageRates } from "./schedule";
import { snapshotAccount } from "./snapshots";
import { recomputeAccounts, type StoredVideo, upsertVideos, type VideoWrite } from "./store";

/** Why a listing ran: as `research_tasks.purpose`. */
export type ListingPurpose = (typeof RESEARCH_LISTING_PURPOSES)[number];

/** Who listed a page and how: the official API, a studio Mac, or pasted links. */
export interface ListingOrigin {
  source: ResearchListSource;
  /** The Mac that ran `cm`, for `agent`. */
  deviceId?: string | null;
  /**
   * Why it ran. A `metrics` listing (the numbers refresh) leaves the page's next scheduled
   * refresh alone and is quiet in the activity feed unless it found something.
   */
  purpose?: ListingPurpose | null;
  /** The task that ran it, for the activity feed. */
  taskId?: string | null;
}

/** Breakouts one listing names in the activity feed, the highest first. */
const BREAKOUT_EVENTS = 5;
/** Only posts this recent count as a new breakout. */
const BREAKOUT_EVENT_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

export interface StoredListing {
  created: number;
  updated: number;
  /** Post snapshots written: one per post whose counts changed. */
  snapshots: number;
  posts: StoredVideo[];
  account: ResearchAccountRow;
}

const VIDEO_SOURCE: Readonly<Record<ResearchListSource, ResearchVideoSource>> = {
  official_api: "business_discovery",
  agent: "agent",
  manual: "manual",
};

/** Kinds that are never extracted: their posts are `skipped` from the start. */
const NOT_EXTRACTED = ["image", "text"] as const;

function postedAt(value: string | null): Date | null {
  if (value === null) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function videoWrite(post: ListedPost, source: ResearchVideoSource): VideoWrite {
  return {
    externalId: post.id,
    source,
    url: post.url,
    caption: post.caption,
    postedAt: postedAt(post.postedAt),
    postedAtApprox: post.postedAtApprox,
    durationS: post.durationS,
    kind: post.kind,
    width: post.width,
    height: post.height,
    // A count the source does not give keeps the one stored (X gives no views).
    views: post.views ?? undefined,
    likes: post.likes ?? undefined,
    comments: post.comments ?? undefined,
    shares: post.shares ?? undefined,
    saves: post.saves ?? undefined,
    isRepost: post.isRepost,
    thumbnailUrl: pictureUrlOf(post.thumbnailUrl ?? undefined, RESEARCH_MEDIA_HOSTS) ?? null,
  };
}

/** The page's recent posts that are breakouts now, by id. */
async function recentBreakouts(
  executor: Executor,
  accountId: string,
  since: Date,
): Promise<Map<string, number>> {
  const rows = await executor
    .select({ id: researchVideos.id, score: researchVideos.outlierScore })
    .from(researchVideos)
    .where(
      and(
        eq(researchVideos.accountId, accountId),
        gte(researchVideos.outlierScore, RESEARCH_BREAKOUT_OUTLIER),
        gte(sql`coalesce(${researchVideos.postedAt}, ${researchVideos.firstSeenAt})`, since),
      ),
    );
  return new Map(rows.map((row) => [row.id, row.score ?? 0]));
}

/** Validates a listing as the server stores it: 400 `validation_failed` with paths otherwise. */
export function parseListing(value: unknown): ProfileListing {
  const parsed = ProfileListingSchema.safeParse(value);
  if (!parsed.success) throw validationFailed(issueDetails(parsed.error));
  return parsed.data;
}

/** The median likes of the account's most recent posts with likes. */
async function medianLikes(executor: Executor, accountId: string): Promise<number | null> {
  const recent = await executor
    .select({ likes: researchVideos.likes })
    .from(researchVideos)
    .where(and(eq(researchVideos.accountId, accountId), isNotNull(researchVideos.likes)))
    .orderBy(desc(sql`coalesce(${researchVideos.postedAt}, ${researchVideos.firstSeenAt})`))
    .limit(RESEARCH_MEDIAN_VIDEOS);
  return median(recent.flatMap((row) => (row.likes === null ? [] : [row.likes])));
}

/**
 * Stores one listing of a page in `executor` (a transaction): the account fields and one account
 * snapshot for the day, every listed post upserted by its platform id (a snapshot only when its
 * counts changed), images and text posts marked `skipped`, the medians and outlier scores
 * recomputed, and the listing's source, limits and next refresh. Posts missing from a shorter
 * listing are never deleted. 409 `wrong_page` when the listing is of another platform.
 */
export async function storeListing(
  ctx: ResearchContext,
  executor: Executor,
  page: ResearchAccountRow,
  listing: ProfileListing,
  origin: ListingOrigin,
): Promise<StoredListing> {
  if (listing.profile.platform !== page.platform) {
    throw conflict(`The listing is of a ${listing.profile.platform} page, not ${page.platform}.`, {
      reason: "wrong_page",
    });
  }
  const now = ctx.clock.now();
  const source = VIDEO_SOURCE[origin.source];
  const breakoutSince = new Date(now.getTime() - BREAKOUT_EVENT_DAYS * DAY_MS);
  const before = await recentBreakouts(executor, page.id, breakoutSince);
  const posts = await upsertVideos(
    executor,
    page,
    listing.listed.slice(0, LISTING_LIMITS.posts).map((post) => videoWrite(post, source)),
    now,
  );
  if (posts.length > 0) {
    await executor
      .update(researchVideos)
      .set({ extractStatus: "skipped" })
      .where(
        and(
          inArray(
            researchVideos.id,
            posts.map((post) => post.id),
          ),
          inArray(researchVideos.kind, [...NOT_EXTRACTED]),
          eq(researchVideos.extractStatus, "none"),
        ),
      );
  }
  await recomputeAccounts(executor, [page.id]);
  const profile = listing.profile;
  const keep = <T>(value: T | null, stored: T | null) => (value === null ? stored : value);
  const [account] = await executor
    .update(researchAccounts)
    .set({
      displayName: keep(profile.name, page.displayName),
      bio: keep(profile.bio?.slice(0, 2_000) ?? null, page.bio),
      link: keep(profile.link, page.link),
      category: keep(profile.category, page.category),
      verified: keep(profile.verified, page.verified),
      followers: keep(profile.followers, page.followers),
      following: keep(profile.following, page.following),
      postsCount: keep(profile.posts, page.postsCount),
      externalId: keep(profile.externalId, page.externalId),
      medianLikes: await medianLikes(executor, page.id),
      listSource: origin.source,
      lastListedDeviceId: origin.source === "agent" ? (origin.deviceId ?? null) : null,
      listStrategy: profile.strategy,
      listLimits: profile.limits,
      listError: null,
      lastListedAt: now,
      // The numbers refresh reads recent posts between scheduled listings: it leaves the plan be.
      nextRefreshAt:
        page.status !== "active"
          ? null
          : origin.purpose === "metrics" && page.nextRefreshAt !== null
            ? page.nextRefreshAt
            : plannedRefreshAt(page.refreshCadence, now, ctx.random),
      updatedAt: now,
    })
    .where(eq(researchAccounts.id, page.id))
    .returning();
  if (account === undefined) throw new Error("the research page was not updated");
  await recomputePageRates(executor, page.id, now);
  await snapshotAccount(executor, account, origin.source, now);
  const created = posts.filter((post) => post.created).length;
  const after = await recentBreakouts(executor, page.id, breakoutSince);
  const fresh = [...after]
    .filter(([id]) => !before.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, BREAKOUT_EVENTS);
  const words = { handle: page.handle, platform: page.platform };
  const common = {
    workspaceId: page.workspaceId,
    pageId: page.id,
    taskId: origin.taskId ?? null,
    deviceId: origin.source === "agent" ? (origin.deviceId ?? null) : null,
  };
  if (origin.purpose !== "metrics" || created > 0 || fresh.length > 0) {
    await recordResearchEvent(ctx, executor, {
      ...common,
      kind: "listing_done",
      data: {
        ...words,
        listedBy: origin.source,
        purpose: origin.purpose ?? null,
        created,
        updated: posts.length - created,
        breakouts: fresh.length,
      },
    });
  }
  if (fresh.length > 0) {
    const rows = await executor
      .select({
        id: researchVideos.id,
        views: researchVideos.views,
        caption: researchVideos.caption,
      })
      .from(researchVideos)
      .where(
        inArray(
          researchVideos.id,
          fresh.map(([id]) => id),
        ),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const [id, score] of fresh) {
      const post = byId.get(id);
      await recordResearchEvent(ctx, executor, {
        ...common,
        postId: id,
        kind: "breakout_detected",
        data: {
          ...words,
          outlierScore: score,
          views: post?.views ?? null,
          caption: eventCaption(post?.caption),
        },
      });
    }
  }
  ctx.media?.afterListing(executor, page.id, listing.profile.avatarUrl ?? null);
  return {
    created,
    updated: posts.filter((post) => !post.created).length,
    snapshots: posts.filter((post) => post.snapshot).length,
    posts,
    account,
  };
}
