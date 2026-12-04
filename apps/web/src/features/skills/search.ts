import { z } from "zod";

/** A skill page's address: `?version=2` shows an earlier version, `?file=templates/hook.md` another file. */
export const SkillSearchSchema = z.object({
  version: z.coerce.number().int().min(1).optional().catch(undefined),
  file: z.string().min(1).max(200).optional().catch(undefined),
});
export type SkillSearch = z.infer<typeof SkillSearchSchema>;
