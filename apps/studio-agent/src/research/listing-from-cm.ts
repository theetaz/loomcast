import {
  LISTING_LIMITS,
  LISTING_VERSION,
  type ProfileListing,
  ProfileListingSchema,
  RESEARCH_PLATFORMS,
  RESEARCH_POST_KINDS,
  type ResearchPlatform,
  type StudioRunWarning,
} from "@loomcast/contracts";

// `cm research page --pipeline list --json` prints `ProfileListing` v1 (Content Machine's
// `fetch.ProfileListing`). Its shape is close to the contract but not exact: it carries no
// `listingVersion`, prints empty strings where the contract has null, and may list a post the
// contract cannot take. This maps it onto `ProfileListingSchema`, keeping every post that fits and
// counting the ones left out, and checks the result whole. All of it is third-party text.

const L = LISTING_LIMITS;

/** `cm` printed something that is not a listing the server could take. */
export class ListingError extends Error {
  override readonly name = "ListingError";
}

export interface MappedListing {
  readonly listing: ProfileListing;
  /** One warning when posts were left out, else none. */
  readonly warnings: StudioRunWarning[];
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** A trimmed string cut to `max`, or null when empty or not a string. */
function textOrNull(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length === 0) return null;
  return text.length <= max ? text : text.slice(0, max);
}

/**
 * An https image address no longer than `max`, or null: a thumbnail or profile picture `cm` may
 * print (`thumbnailUrl`/`thumbnail`, `avatarUrl`/`avatar`). A longer address is dropped, not cut.
 */
function imageUrlOrNull(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length === 0 || text.length > max || !text.startsWith("https://")) return null;
  return text;
}

function countOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function boolOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function sizeOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 20_000
    ? value
    : null;
}

function timestampOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function isPlatform(value: unknown): value is ResearchPlatform {
  return typeof value === "string" && (RESEARCH_PLATFORMS as readonly string[]).includes(value);
}

/**
 * The listing `cm` printed, as `ProfileListing` v1. `expected` is the page the task lists: its
 * platform must match and its handle fills in a missing one. Throws a `ListingError` when the
 * output is not a listing of that page.
 */
export function listingFromCm(
  output: unknown,
  expected: { readonly platform: ResearchPlatform; readonly handle: string },
): MappedListing {
  const root = record(output);
  if (root.listingVersion !== undefined && root.listingVersion !== LISTING_VERSION) {
    throw new ListingError(`cm printed listing version ${String(root.listingVersion)}, not 1`);
  }
  const profile = record(root.profile);
  if (!Array.isArray(root.listed) || Object.keys(profile).length === 0) {
    throw new ListingError("cm did not print a profile listing");
  }
  const platform = profile.platform ?? expected.platform;
  if (!isPlatform(platform) || platform !== expected.platform) {
    throw new ListingError(`cm listed a ${String(platform)} page, not a ${expected.platform} one`);
  }

  const listed: ProfileListing["listed"] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const entry of root.listed) {
    if (listed.length >= L.posts) {
      dropped += 1;
      continue;
    }
    const post = record(entry);
    const id = textOrNull(post.id, Number.POSITIVE_INFINITY);
    const url = textOrNull(post.url, Number.POSITIVE_INFINITY);
    const kind = post.kind;
    if (
      id === null ||
      id.length > L.externalId ||
      url === null ||
      url.length > L.url ||
      typeof kind !== "string" ||
      !(RESEARCH_POST_KINDS as readonly string[]).includes(kind) ||
      seen.has(id)
    ) {
      dropped += 1;
      continue;
    }
    seen.add(id);
    const durationS =
      typeof post.durationS === "number" && post.durationS >= 0 && post.durationS <= L.durationS
        ? post.durationS
        : null;
    listed.push({
      id,
      url,
      kind: kind as ProfileListing["listed"][number]["kind"],
      caption: textOrNull(post.caption, L.caption),
      postedAt: timestampOrNull(post.postedAt),
      postedAtApprox: post.postedAtApprox === true,
      durationS,
      width: sizeOrNull(post.width),
      height: sizeOrNull(post.height),
      views: countOrNull(post.views),
      likes: countOrNull(post.likes),
      comments: countOrNull(post.comments),
      shares: countOrNull(post.shares),
      saves: countOrNull(post.saves),
      isRepost: post.isRepost === true,
      thumbnailUrl: imageUrlOrNull(post.thumbnailUrl ?? post.thumbnail, L.url),
    });
  }

  const limits = Array.isArray(profile.limits)
    ? profile.limits
        .map((limit) => textOrNull(limit, L.limit))
        .filter((limit): limit is string => limit !== null)
        .slice(0, L.limits)
    : [];
  const candidate = {
    listingVersion: LISTING_VERSION,
    profile: {
      platform,
      handle: textOrNull(profile.handle, L.handle) ?? expected.handle,
      externalId: textOrNull(profile.externalId, L.externalId),
      name: textOrNull(profile.name, L.name),
      bio: textOrNull(profile.bio, L.bio),
      link: textOrNull(profile.link, L.link),
      category: textOrNull(profile.category, L.category),
      verified: boolOrNull(profile.verified),
      followers: countOrNull(profile.followers),
      following: countOrNull(profile.following),
      posts: countOrNull(profile.posts),
      strategy: textOrNull(profile.strategy, L.strategy),
      avatarUrl: imageUrlOrNull(profile.avatarUrl ?? profile.avatar, L.url),
      limits,
    },
    listed,
  };
  const parsed = ProfileListingSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ListingError(
      `cm printed a listing the server would refuse (${issue?.path.join(".") ?? "listing"}: ${issue?.message ?? "invalid"})`,
    );
  }
  const warnings: StudioRunWarning[] =
    dropped === 0
      ? []
      : [
          {
            code: "posts_dropped",
            message: `${dropped} listed post${dropped === 1 ? " was" : "s were"} left out: no id, link or known kind, a repeat, or past ${L.posts}.`,
          },
        ];
  return { listing: parsed.data, warnings };
}
