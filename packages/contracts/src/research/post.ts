import { z } from "zod";
import { JobErrorSchema } from "../api/jobs";
import { TimestampSchema } from "../common";
import { PostIntelFrameSchema, PostIntelShotSchema, StoredPostIntelSchema } from "./intel";
import { ResearchPageRefSchema } from "./page";
import { ResearchVideoSchema } from "./research";
import { ResearchTaskSchema } from "./task";

// A research post: one listed post of a page (a `research_videos` row; the UI calls it a post).
// Captions and every intel string are third-party text.

/** What a listed post is. Images and text posts are never extracted (`skipped`). */
export const RESEARCH_POST_KINDS = ["reel", "short", "video", "image", "carousel", "text"] as const;
export const ResearchPostKindSchema = z.enum(RESEARCH_POST_KINDS);
export type ResearchPostKind = (typeof RESEARCH_POST_KINDS)[number];

/**
 * `none → queued → running → done | failed`; `skipped` for images and text posts, which are
 * never extracted.
 */
export const RESEARCH_EXTRACT_STATUSES = [
  "none",
  "queued",
  "running",
  "done",
  "failed",
  "skipped",
] as const;
export const ResearchExtractStatusSchema = z.enum(RESEARCH_EXTRACT_STATUSES);
export type ResearchExtractStatus = (typeof RESEARCH_EXTRACT_STATUSES)[number];

/**
 * Whether the post can still be read without a login. Anything but `ok` is final: the post keeps
 * its data and is marked unavailable ("The post was removed on …").
 */
export const RESEARCH_AVAILABILITY = [
  "ok",
  "login_required",
  "private_or_removed",
  "geo_blocked",
] as const;
export const ResearchAvailabilitySchema = z.enum(RESEARCH_AVAILABILITY);
export type ResearchAvailability = (typeof RESEARCH_AVAILABILITY)[number];

const count = z.number().int().min(0);

/**
 * Where a post's thumbnail stands: `pending` until it is fetched (at ingest, or by the
 * `research.media` backfill), `stored` once it is in our storage, `failed` after the platform
 * refused it three times, `unavailable` when no thumbnail address is known for it (platforms that
 * give none until a listing carries one). Videos are never stored, only one small image.
 */
export const RESEARCH_THUMBNAIL_STATUSES = ["pending", "stored", "failed", "unavailable"] as const;
export const ResearchThumbnailStatusSchema = z.enum(RESEARCH_THUMBNAIL_STATUSES);
export type ResearchThumbnailStatus = (typeof RESEARCH_THUMBNAIL_STATUSES)[number];

/** A research video with what listing and extraction add. */
export const ResearchPostSchema = ResearchVideoSchema.extend({
  /** Null for posts stored before listings said what they are. */
  kind: ResearchPostKindSchema.nullable(),
  width: count.nullable(),
  height: count.nullable(),
  saves: count.nullable(),
  isRepost: z.boolean(),
  /** True when `postedAt` is the source's estimate. */
  postedAtApprox: z.boolean(),
  availability: ResearchAvailabilitySchema,
  /** When availability was last checked; null when never. */
  checkedAt: TimestampSchema.nullable(),
  extractStatus: ResearchExtractStatusSchema,
  extractError: JobErrorSchema.nullable(),
  /** A short-lived signed URL of the stored cover frame; null before an extraction kept one. */
  coverUrl: z.string().nullable(),
  /**
   * A short-lived signed URL of the post's stored thumbnail (the platform's own, downloaded once),
   * else the extraction's cover; null when neither is stored yet.
   */
  thumbnailUrl: z.string().nullable(),
  thumbnailStatus: ResearchThumbnailStatusSchema,
  /** When its numbers were last read from the platform ("Updated 12 min ago"). */
  metricsAt: TimestampSchema.nullable(),
  hasIntel: z.boolean(),
});
export type ResearchPost = z.infer<typeof ResearchPostSchema>;

/** The counts of a post each time they changed, oldest first. */
export const ResearchPostSnapshotSchema = z.object({
  capturedAt: TimestampSchema,
  views: count.nullable(),
  likes: count.nullable(),
  comments: count.nullable(),
  shares: count.nullable(),
});
export type ResearchPostSnapshot = z.infer<typeof ResearchPostSnapshotSchema>;

/** The keyframe sprite: one signed image whose cells the page shows with `background-position`. */
export const ResearchSpriteSchema = z.object({
  url: z.string(),
  cols: z.number().int().min(1),
  rows: z.number().int().min(1),
  cellW: z.number().int().min(1),
  cellH: z.number().int().min(1),
});
export type ResearchSprite = z.infer<typeof ResearchSpriteSchema>;

/**
 * `research.posts.get`: the "what we know" page. `intel`, `shots` and `frames` are empty or null
 * until an extraction is done; `sprite` is null when the frames budget refused it
 * (`sprite_skipped`); `task` is the newest extraction task, active or not.
 */
export const ResearchPostDetailSchema = z.object({
  post: ResearchPostSchema,
  page: ResearchPageRefSchema,
  intel: StoredPostIntelSchema.nullable(),
  shots: z.array(PostIntelShotSchema),
  frames: z.array(PostIntelFrameSchema),
  sprite: ResearchSpriteSchema.nullable(),
  snapshots: z.array(ResearchPostSnapshotSchema),
  task: ResearchTaskSchema.nullable(),
});
export type ResearchPostDetail = z.infer<typeof ResearchPostDetailSchema>;
