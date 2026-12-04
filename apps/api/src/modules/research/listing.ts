import {
  LISTING_LIMITS,
  type ListedPost,
  type ProfileListing,
  ProfileListingSchema,
  RESEARCH_MEDIAN_VIDEOS,
  type ResearchListSource,
  type ResearchVideoSource,
} from "@loomcast/contracts";
import { type ResearchAccountRow, researchAccounts, researchVideos } from "@loomcast/db";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { conflict, validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";
import type { ResearchContext } from "./context";
import { median } from "./math";
import { plannedRefreshAt } from "./pages";
import { recomputePageRates } from "./schedule";
import { snapshotAccount } from "./snapshots";
import { recomputeAccounts, type StoredVideo, upsertVideos, type VideoWrite } from "./store";

/** Who listed a page and how: the official API, a studio Mac, or pasted links. */
export interface ListingOrigin {
  source: ResearchListSource;
  /** The Mac that ran `cm`, for `agent`. */
  deviceId?: string | null;
}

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
  };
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
  const posts = await upsertVideos(
    executor,
    page,
    listing.listed.slice(0, LISTING_LIMITS.posts).map((post) => videoWrite(post, source)),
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
      nextRefreshAt:
        page.status === "active" ? plannedRefreshAt(page.refreshCadence, now, ctx.random) : null,
      updatedAt: now,
    })
    .where(eq(researchAccounts.id, page.id))
    .returning();
  if (account === undefined) throw new Error("the research page was not updated");
  await recomputePageRates(executor, page.id, now);
  await snapshotAccount(executor, account, origin.source, now);
  return {
    created: posts.filter((post) => post.created).length,
    updated: posts.filter((post) => !post.created).length,
    snapshots: posts.filter((post) => post.snapshot).length,
    posts,
    account,
  };
}
