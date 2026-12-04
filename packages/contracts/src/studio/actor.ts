import { z } from "zod";
import { IdSchema } from "../common";

/**
 * Who did something in a studio project: a person, an agent acting through a token (its label is
 * the token's name, such as "Claude Code"), or the server itself. Never carries a token value.
 */
export const STUDIO_ACTOR_KINDS = ["user", "agent", "system"] as const;
export const StudioActorKindSchema = z.enum(STUDIO_ACTOR_KINDS);
export type StudioActorKind = (typeof STUDIO_ACTOR_KINDS)[number];

export const ActorRefSchema = z.object({
  kind: StudioActorKindSchema,
  /** The person, or the person an agent's token belongs to. */
  userId: IdSchema.nullable(),
  label: z.string(),
});
export type ActorRef = z.infer<typeof ActorRefSchema>;
