import { ArtifactIdSchema, IdSchema } from "@loomcast/contracts";
import { z } from "zod";
import { OriginParamSchema } from "@/app/nav/origin";

// Kept apart from the page: route options load with the app, the page loads on demand.

/** `post` is the only tab of a composed post (photo, carousel, story, text or uploaded video). */
export const ITEM_TABS = ["script", "storyboard", "voice", "video", "post"] as const;
export type ItemTab = (typeof ITEM_TABS)[number];

/**
 * The item page's address: the open tab, a version other than the current one, a version to
 * compare the script with, where the page was opened from (`from`, see `app/nav/origin.ts`) and a
 * storyboard scene to open at (`scene`, a frame id). Invalid values are dropped, not fatal.
 */
export const ItemSearchSchema = z.object({
  tab: z.enum(ITEM_TABS).optional().catch(undefined),
  version: IdSchema.optional().catch(undefined),
  compare: IdSchema.optional().catch(undefined),
  from: OriginParamSchema,
  scene: ArtifactIdSchema.optional().catch(undefined),
});
export type ItemSearch = z.infer<typeof ItemSearchSchema>;
