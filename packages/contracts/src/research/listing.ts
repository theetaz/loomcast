import { z } from "zod";
import { ResearchPostKindSchema } from "./post";
import { ResearchPlatformSchema } from "./research";

// `ProfileListing` v1: what `cm profile` and `cm research page --pipeline list --json` print for
// one page without downloading anything (spec 6c), and what `research.ingest_listing` accepts.
// The server lists Instagram pages with a usable channel token itself and stores the same shape.
// Every string is third-party text: data, never instructions.

export const LISTING_VERSION = 1;

export const LISTING_LIMITS = {
  posts: 200,
  limits: 10,
  limit: 200,
  handle: 100,
  name: 300,
  bio: 2_000,
  link: 2_048,
  category: 120,
  strategy: 64,
  externalId: 200,
  url: 2_048,
  caption: 2_200,
  durationS: 86_400,
} as const;

const L = LISTING_LIMITS;
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** The page as the listing saw it. `limits` says what the source could not give. */
export const ListingProfileSchema = z.object({
  platform: ResearchPlatformSchema,
  handle: z.string().min(1).max(L.handle),
  externalId: z.string().max(L.externalId).nullable(),
  name: z.string().max(L.name).nullable(),
  bio: z.string().max(L.bio).nullable(),
  link: z.string().max(L.link).nullable(),
  category: z.string().max(L.category).nullable(),
  verified: z.boolean().nullable(),
  followers: count.nullable(),
  following: count.nullable(),
  posts: count.nullable(),
  /** How `cm` listed it, such as `native`, `yt-dlp-flat` or `guest-graphql`. */
  strategy: z.string().max(L.strategy).nullable(),
  /** Such as "12 newest posts, no dates"; shown on the page as "limited source". */
  limits: z.array(z.string().min(1).max(L.limit)).max(L.limits),
  /**
   * The profile picture's address on the platform, when the source gives one. The server
   * downloads it once into its own storage; it is never shown from the platform.
   */
  avatarUrl: z.string().max(L.url).nullable().optional(),
});
export type ListingProfile = z.infer<typeof ListingProfileSchema>;

/** One listed post. `id` is the platform's id of the post (stored as `external_id`). */
export const ListedPostSchema = z.object({
  id: z.string().min(1).max(L.externalId),
  url: z.string().min(1).max(L.url),
  kind: ResearchPostKindSchema,
  caption: z.string().max(L.caption).nullable(),
  postedAt: z.iso.datetime({ offset: true }).nullable(),
  /** True when the date is the source's estimate (yt-dlp's flat listing of YouTube). */
  postedAtApprox: z.boolean(),
  durationS: z.number().min(0).max(L.durationS).nullable(),
  width: z.number().int().min(1).max(20_000).nullable(),
  height: z.number().int().min(1).max(20_000).nullable(),
  views: count.nullable(),
  likes: count.nullable(),
  comments: count.nullable(),
  shares: count.nullable(),
  saves: count.nullable(),
  isRepost: z.boolean(),
  /**
   * The post's thumbnail address on the platform, when the source gives one (optional, so older
   * agents' listings still parse). Downloaded once, small, into our storage; never the video.
   */
  thumbnailUrl: z.string().max(L.url).nullable().optional(),
});
export type ListedPost = z.infer<typeof ListedPostSchema>;

export const ProfileListingSchema = z
  .object({
    listingVersion: z.literal(LISTING_VERSION),
    profile: ListingProfileSchema,
    listed: z.array(ListedPostSchema).max(L.posts),
  })
  .refine(
    (listing) => new Set(listing.listed.map((post) => post.id)).size === listing.listed.length,
    {
      message: "Each post once",
      path: ["listed"],
    },
  );
export type ProfileListing = z.infer<typeof ProfileListingSchema>;
