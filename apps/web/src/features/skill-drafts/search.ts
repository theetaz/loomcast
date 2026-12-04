import { IdSchema } from "@loomcast/contracts";
import { z } from "zod";
import { SKILL_DRAFT_FILTERS } from "./format";

/**
 * Studio > Skills > Drafts' address: `?status=published` filters the list; `?project=<id>` opens
 * "Create a skill from this analysis" for that project, and `&run=<id>` names the analysis to
 * learn from.
 */
export const SkillDraftsSearchSchema = z.object({
  status: z.enum(SKILL_DRAFT_FILTERS).optional().catch(undefined),
  project: IdSchema.optional().catch(undefined),
  run: IdSchema.optional().catch(undefined),
});
export type SkillDraftsSearch = z.infer<typeof SkillDraftsSearchSchema>;
