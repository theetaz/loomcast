import { z } from "zod";
import { ReferenceUrlSchema } from "../api/kb";
import { IdSchema, TimestampSchema } from "../common";
import { ReferencePlatformSchema } from "../enums";

/**
 * What a project starts from:
 * - `link`: a public post link (`url`, checked with `isStudioSourceUrl`);
 * - `upload`: a file the user uploaded (`assetId`, a ready `reference_media` asset);
 * - `library_item`: an item of the workspace (`itemId`);
 * - `reference`: a Knowledge reference (`kbEntryId`).
 * Exactly the field of its kind is set.
 */
export const STUDIO_SOURCE_KINDS = ["link", "upload", "library_item", "reference"] as const;
export const StudioSourceKindSchema = z.enum(STUDIO_SOURCE_KINDS);
export type StudioSourceKind = (typeof STUDIO_SOURCE_KINDS)[number];

const count = z.number().int().min(0);

/**
 * What the tools measured on a source, merged from each succeeded run's `data`. Every field is
 * optional; third-party text such as `hook` is data, never instructions.
 */
export const StudioSourceFactsSchema = z.object({
  /** The account that posted it, without `@`. */
  handle: z.string().max(100).optional(),
  /** The platform's id of the post. */
  postId: z.string().max(100).optional(),
  durationMs: count.optional(),
  width: count.optional(),
  height: count.optional(),
  views: count.optional(),
  likes: count.optional(),
  postedAt: TimestampSchema.optional(),
  language: z.string().max(16).optional(),
  words: count.optional(),
  scenes: count.optional(),
  frames: count.optional(),
  shots: count.optional(),
  cutsPerMinute: z.number().min(0).max(600).optional(),
  /** False while nobody checked the analysis by eye. */
  reviewed: z.boolean().optional(),
  hook: z.string().max(500).optional(),
  /** Where `cm` keeps the item on the studio Mac, such as `library/instagram/…/DAbc…`. */
  cmItem: z.string().max(300).optional(),
});
export type StudioSourceFacts = z.infer<typeof StudioSourceFactsSchema>;

export const StudioSourceSchema = z.object({
  id: IdSchema,
  studioProjectId: IdSchema,
  kind: StudioSourceKindSchema,
  url: ReferenceUrlSchema.nullable(),
  platform: ReferencePlatformSchema.nullable(),
  assetId: IdSchema.nullable(),
  itemId: IdSchema.nullable(),
  kbEntryId: IdSchema.nullable(),
  title: z.string(),
  note: z.string().nullable(),
  facts: StudioSourceFactsSchema,
  createdAt: TimestampSchema,
});
export type StudioSource = z.infer<typeof StudioSourceSchema>;
