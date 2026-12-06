import { z } from "zod";
import { AssetSchema } from "../api/assets";
import { IdSchema, TimestampSchema } from "../common";
import { type ProgressStepKey, ProgressStepKeySchema } from "../pipeline/progress";
import { ActorRefSchema } from "./actor";
import { ChatModelIdSchema } from "./chat-models";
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
 * Role prefixes and the pipeline stage their artifacts belong to. A role matches a prefix when it
 * is the prefix itself or starts with it and a dot (`storyboard` and `storyboard.beats` alike).
 */
export const STUDIO_ARTIFACT_STAGE_PREFIXES: ReadonlyArray<readonly [string, ProgressStepKey]> = [
  ["analysis", "research"],
  ["research", "research"],
  ["script", "script"],
  ["storyboard", "script"],
  ["voice", "voice"],
  ["visuals", "visuals"],
  ["look", "visuals"],
  ["still", "visuals"],
  ["render", "render"],
  ["checks", "checks"],
  ["reelcheck", "checks"],
];

/** The stage an artifact role belongs to by its prefix, or null when no prefix is known. */
export function stageOfArtifactRole(role: string): ProgressStepKey | null {
  for (const [prefix, stage] of STUDIO_ARTIFACT_STAGE_PREFIXES) {
    if (role === prefix || role.startsWith(`${prefix}.`)) return stage;
  }
  return null;
}

/**
 * The stage an artifact is filed under when its writer names none: the stage of the run it came
 * from, else the stage its role belongs to (`stageOfArtifactRole`), else null.
 */
export function deriveArtifactStage(input: {
  role: string;
  runStage?: string | null | undefined;
}): ProgressStepKey | null {
  const fromRun = ProgressStepKeySchema.safeParse(input.runStage);
  if (fromRun.success) return fromRun.data;
  return stageOfArtifactRole(input.role);
}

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
  /**
   * The pipeline stage the artifact belongs to: the one its writer named, else the stage of its
   * run, else the one its role implies (`deriveArtifactStage`). Null when none applies. Optional
   * until every server sends it.
   */
  stage: ProgressStepKeySchema.nullable().optional(),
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
  /**
   * The chat model that made it (a `CHAT_MODELS` id), when a project chat filed it for a
   * delegated step. Optional until every server sends it.
   */
  model: ChatModelIdSchema.nullable().optional(),
  createdBy: ActorRefSchema,
  createdAt: TimestampSchema,
});
export type StudioArtifact = z.infer<typeof StudioArtifactSchema>;

/** One artifact with its text. Text that came from a run is third-party data. */
export const StudioArtifactDetailSchema = StudioArtifactSchema.extend({
  text: z.string().nullable(),
});
export type StudioArtifactDetail = z.infer<typeof StudioArtifactDetailSchema>;
