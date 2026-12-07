import {
  LISTING_LIMITS,
  LISTING_VERSION,
  type ListedPost,
  type ProfileListing,
  type ResearchPostKind,
  researchExternalIdFromUrl,
} from "@loomcast/contracts";
import type { ResearchAccountRow } from "@loomcast/db";
import { type Executor, transaction } from "../../lib/db";
import { HttpError } from "../../lib/errors";
import type { BusinessDiscoveryResult, DiscoveredMedia } from "../../lib/meta-graph";
import {
  type DiscoveryDeps,
  lookupInstagramAccount,
  publicVideoLink,
} from "../competitors/discovery";
import type { ResearchContext } from "./context";
import { type ListingOrigin, type StoredListing, storeListing } from "./listing";

// Instagram pages listed on the server through the official Graph API's Business Discovery, with a
// connected Instagram channel's token (spec 6d, 10c). Moved here from competitor scans. Any refusal
// (no channel, no Meta app, a personal account, a refused call) falls back to a `list` task on a
// studio Mac, which lists the page logged out and marks it "limited source".

export type OfficialListing =
  | { kind: "listed"; stored: StoredListing }
  | { kind: "fallback"; reason: string; message: string };

function kindOf(media: DiscoveredMedia): ResearchPostKind {
  if (media.mediaProductType === "REELS") return "reel";
  if (media.mediaType === "VIDEO") return "video";
  if (media.mediaType === "CAROUSEL_ALBUM") return "carousel";
  return "image";
}

function isoOrNull(value: string | null): string | null {
  if (value === null) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** What Business Discovery read, as a `ProfileListing` of the page. */
export function officialListing(
  page: Pick<ResearchAccountRow, "handle">,
  result: BusinessDiscoveryResult,
): ProfileListing {
  const listed: ListedPost[] = [];
  const seen = new Set<string>();
  for (const media of result.media) {
    if (media.permalink === null) continue;
    const kind = kindOf(media);
    const url =
      kind === "reel" || kind === "video"
        ? (publicVideoLink(media.permalink, "instagram") ?? media.permalink)
        : media.permalink;
    const id = researchExternalIdFromUrl("instagram", url) ?? media.id;
    if (seen.has(id) || listed.length >= LISTING_LIMITS.posts) continue;
    seen.add(id);
    listed.push({
      id,
      url: url.slice(0, LISTING_LIMITS.url),
      kind,
      caption: media.caption?.slice(0, LISTING_LIMITS.caption) ?? null,
      postedAt: isoOrNull(media.timestamp),
      postedAtApprox: false,
      durationS: null,
      width: null,
      height: null,
      views: media.viewCount,
      likes: media.likeCount,
      comments: media.commentsCount,
      shares: null,
      saves: null,
      isRepost: false,
      thumbnailUrl: media.pictureUrl?.slice(0, LISTING_LIMITS.url) ?? null,
    });
  }
  return {
    listingVersion: LISTING_VERSION,
    profile: {
      platform: "instagram",
      handle: page.handle,
      externalId: null,
      name: result.name?.slice(0, LISTING_LIMITS.name) ?? null,
      bio: null,
      link: null,
      category: null,
      verified: null,
      followers: result.followersCount,
      following: null,
      posts: result.mediaCount,
      strategy: "business_discovery",
      limits: result.viewCounts ? [] : ["No views: Instagram did not share them"],
      avatarUrl: result.profilePictureUrl?.slice(0, LISTING_LIMITS.url) ?? null,
    },
    listed,
  };
}

/**
 * Lists an Instagram page through Business Discovery and stores it (in `executor`, or a
 * transaction of its own) with source `official_api`. A refusal is answered as `fallback` with
 * its reason (`no_instagram_channel`, `not_configured`, `not_professional_account`,
 * `platform_error`); the network call happens before any transaction opens.
 */
export async function listInstagramOfficially(
  ctx: ResearchContext,
  page: ResearchAccountRow,
  executor?: Executor,
  origin: Pick<ListingOrigin, "purpose" | "taskId"> = {},
): Promise<OfficialListing> {
  if (page.platform !== "instagram") {
    return {
      kind: "fallback",
      reason: "not_instagram",
      message: "Only Instagram has an official listing.",
    };
  }
  const { vault, platforms } = ctx.deps;
  if (ctx.deps.instagramLookup === undefined && (vault === undefined || platforms === undefined)) {
    return {
      kind: "fallback",
      reason: "not_configured",
      message: "The Meta app is not configured on the server.",
    };
  }
  const lookup = ctx.deps.instagramLookup ?? lookupInstagramAccount;
  let result: BusinessDiscoveryResult;
  try {
    ({ result } = await lookup({ ...ctx.deps, vault, platforms } as DiscoveryDeps, {
      workspaceId: page.workspaceId,
      handle: page.handle,
    }));
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return { kind: "fallback", reason: error.code, message: error.message };
  }
  const listing = officialListing(page, result);
  const store = (tx: Executor) =>
    storeListing(ctx, tx, page, listing, { source: "official_api", ...origin });
  const stored = executor === undefined ? await transaction(ctx.db, store) : await store(executor);
  return { kind: "listed", stored };
}
