import { z } from "zod";
import { SkillNameSchema, SkillVersionNumberSchema } from "../pipeline/skills";

/** A skill by name, at a pinned version or (null) the latest. */
export const SkillRefSchema = z.object({
  name: SkillNameSchema,
  version: SkillVersionNumberSchema.nullable().default(null),
});
export type SkillRef = z.infer<typeof SkillRefSchema>;
export type SkillRefInput = z.input<typeof SkillRefSchema>;
