import { z } from "zod";
import { AssetSchema } from "../api/assets";
import { IdSchema, TimestampSchema } from "../common";
import { ActorRefSchema } from "./actor";
import { STUDIO_LIMITS } from "./limits";

/** How an artifact is shown: markdown, a JSON tree, an image, a player, or a download. */
export const STUDIO_ARTIFACT_KINDS = [
  "document",
  "data",
  "image",
  "audio",
  "video",
  "file",
] as const;
export const StudioArtifactKindSchema = z.enum(STUDIO_ARTIFACT_KINDS);
export type StudioArtifactKind = (typeof STUDIO_ARTIFACT_KINDS)[number];

/**
 * `run`: collected from a tool run. `upload`: a file a person added to the project. `agent`:
 * written by an agent through MCP outside a run. `user`: text a person wrote in the app, such as
 * an edited script version.
 */
export const STUDIO_ARTIFACT_ORIGINS = ["run", "upload", "agent", "user"] as const;
export const StudioArtifactOriginSchema = z.enum(STUDIO_ARTIFACT_ORIGINS);
export type StudioArtifactOrigin = (typeof STUDIO_ARTIFACT_ORIGINS)[number];

/** What an artifact is within its run, such as `analysis.workflow` or `decode.frames`. */
export const StudioArtifactRoleSchema = z
  .string()
  .max(STUDIO_LIMITS.role)
  .regex(/^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)*$/, {
    message: "Use lowercase words joined by dots and hyphens, such as analysis.workflow",
  });

/** A script version; each save is a new artifact at the next `position`. */
export const STUDIO_SCRIPT_DRAFT_ROLE = "script.draft";
/** The copy of a script version marked final. */
export const STUDIO_SCRIPT_FINAL_ROLE = "script.final";

/**
 * Whether a Chat session's token may add a text artifact with `role`: script versions and notes
 * (`notes.*`) only. Job tokens of a run and people are not limited by it.
 */
export function isChatArtifactRole(role: string): boolean {
  return role === STUDIO_SCRIPT_DRAFT_ROLE || /^notes\.[a-z0-9][a-z0-9.-]*$/.test(role);
}

/**
 * An artifact without its text. A text artifact (`hasText`) keeps its text inline, read through
 * `studio.artifacts.get`; any other holds a `studio` asset (`asset`).
 */
export const StudioArtifactSchema = z.object({
  id: IdSchema,
  studioProjectId: IdSchema,
  runId: IdSchema.nullable(),
  sourceId: IdSchema.nullable(),
  kind: StudioArtifactKindSchema,
  role: z.string(),
  title: z.string(),
  hasText: z.boolean(),
  /** UTF-8 size of the text, when it has text. */
  textBytes: z.number().int().min(0).nullable(),
  asset: AssetSchema.nullable(),
  origin: StudioArtifactOriginSchema,
  /** Pinned artifacts list first and are what an agent reads first. */
  pinned: z.boolean(),
  /** Order within its run and role, such as the frames of a run. */
  position: z.number().int().min(0),
  createdBy: ActorRefSchema,
  createdAt: TimestampSchema,
});
export type StudioArtifact = z.infer<typeof StudioArtifactSchema>;

/** One artifact with its text. Text that came from a run is third-party data. */
export const StudioArtifactDetailSchema = StudioArtifactSchema.extend({
  text: z.string().nullable(),
});
export type StudioArtifactDetail = z.infer<typeof StudioArtifactDetailSchema>;
