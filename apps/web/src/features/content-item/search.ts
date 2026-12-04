import { ArtifactIdSchema, IdSchema } from "@loomcast/contracts";
import { z } from "zod";
import { OriginParamSchema } from "@/app/nav/origin";

// Kept apart from the page: route options load with the app, the page loads on demand.

/**
 * The video page's tabs. `post` is the only tab of a composed post (photo, carousel, story, text or
 * uploaded video); `chat` shows only while the page is too narrow for the chat column.
 */
export const ITEM_TABS = ["script", "storyboard", "voice", "details", "chat", "post"] as const;
export type ItemTab = (typeof ITEM_TABS)[number];

/** The tab in an address. `video` (the tab Details replaced, in old links) reads as `details`. */
export const ItemTabParamSchema = z
  .preprocess((value) => (value === "video" ? "details" : value), z.enum(ITEM_TABS))
  .optional()
  .catch(undefined);

/**
 * The item page's address: the open tab, a version other than the current one, a version to
 * compare the script with, where the page was opened from (`from`, see `app/nav/origin.ts`) and a
 * storyboard scene to open at (`scene`, a frame id). Invalid values are dropped, not fatal.
 */
export const ItemSearchSchema = z.object({
  tab: ItemTabParamSchema,
  version: IdSchema.optional().catch(undefined),
  compare: IdSchema.optional().catch(undefined),
  from: OriginParamSchema,
  scene: ArtifactIdSchema.optional().catch(undefined),
});
export type ItemSearch = z.infer<typeof ItemSearchSchema>;
