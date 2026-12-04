import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { ActorRefSchema } from "./actor";

/** A markdown note of a project, written by a person or by an agent through MCP. */
export const StudioNoteSchema = z.object({
  id: IdSchema,
  studioProjectId: IdSchema,
  title: z.string().nullable(),
  bodyMd: z.string(),
  pinned: z.boolean(),
  author: ActorRefSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type StudioNote = z.infer<typeof StudioNoteSchema>;
