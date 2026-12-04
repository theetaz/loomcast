import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { ActorRefSchema } from "./actor";

/**
 * What a comment is on: the project itself, or one thing in it. `stage` targets carry the stage
 * key (`research`) as their id; every other target but `project` carries the row's id.
 */
export const STUDIO_COMMENT_TARGETS = [
  "project",
  "source",
  "run",
  "artifact",
  "stage",
  "note",
] as const;
export const StudioCommentTargetSchema = z.enum(STUDIO_COMMENT_TARGETS);
export type StudioCommentTarget = (typeof STUDIO_COMMENT_TARGETS)[number];

/** Comments are flat: no threads. */
export const StudioCommentSchema = z.object({
  id: IdSchema,
  studioProjectId: IdSchema,
  target: z.object({
    type: StudioCommentTargetSchema,
    id: z.string().nullable(),
  }),
  body: z.string(),
  author: ActorRefSchema,
  resolvedAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});
export type StudioComment = z.infer<typeof StudioCommentSchema>;
