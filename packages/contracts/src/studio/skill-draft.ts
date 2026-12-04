import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { SkillKindSchema } from "../enums";
import { SKILL_MAX_FILES, SkillFileSchema, SkillNameSchema } from "../pipeline/skills";
import { ActorRefSchema } from "./actor";
import { SkillRefSchema } from "./skill-ref";

/**
 * A skill drafted from a project's analysis, edited in the app and published to the registry by a
 * person. Drafts belong to a workspace; published skills are global.
 *
 * - `drafting`: an author run (`studio.run_skill` with `purpose: "skill_draft"`) is writing it.
 * - `ready`: the files can be reviewed, edited and published.
 * - `failed`: the author run failed; "Try again" queues another.
 * - `published`: read-only; `publishedSkill` names the version. A fork starts a new draft.
 * - `discarded`: kept for the record, hidden from the list by default.
 */
export const SKILL_DRAFT_STATUSES = [
  "drafting",
  "ready",
  "failed",
  "published",
  "discarded",
] as const;
export const SkillDraftStatusSchema = z.enum(SKILL_DRAFT_STATUSES);
export type SkillDraftStatus = (typeof SKILL_DRAFT_STATUSES)[number];

/** Drafts that hold their name: one per name (ignoring case) in a workspace. */
export const LIVE_SKILL_DRAFT_STATUSES = [
  "drafting",
  "ready",
  "failed",
] as const satisfies readonly SkillDraftStatus[];

export function isLiveSkillDraftStatus(status: SkillDraftStatus): boolean {
  return (LIVE_SKILL_DRAFT_STATUSES as readonly SkillDraftStatus[]).includes(status);
}

/**
 * What the skill makes, as chosen in the "Create a skill" dialog: a script (`produces.type`
 * `script`), visuals (`reel`: storyboard and shot plan), or both (`reel` with the stages `script`
 * and `visuals`).
 */
export const SKILL_DRAFT_MAKES = ["script", "visuals", "both"] as const;
export const SkillDraftMakesSchema = z.enum(SKILL_DRAFT_MAKES);
export type SkillDraftMakes = (typeof SKILL_DRAFT_MAKES)[number];

/** A draft as the review page shows it. Its files are untrusted until a person publishes them. */
export const SkillDraftSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  /** The project it was drafted from; null once that project is deleted. */
  studioProjectId: IdSchema.nullable(),
  name: SkillNameSchema,
  kind: SkillKindSchema,
  /** Empty while the first author run is drafting. */
  files: z.array(SkillFileSchema).max(SKILL_MAX_FILES),
  status: SkillDraftStatusSchema,
  /** The published skill version a fork started from. */
  basedOn: SkillRefSchema.nullable(),
  /** The project artifacts it learned from. */
  sourceArtifactIds: z.array(IdSchema),
  /** The newest author run. */
  runId: IdSchema.nullable(),
  /** The version publishing made, once `published`. */
  publishedSkill: SkillRefSchema.nullable(),
  createdBy: ActorRefSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type SkillDraft = z.infer<typeof SkillDraftSchema>;

/** A draft as listed: without its files, with their count and size. */
export const SkillDraftSummarySchema = SkillDraftSchema.omit({ files: true }).extend({
  fileCount: z.number().int().min(0),
  /** UTF-8 bytes of all files. */
  bytes: z.number().int().min(0),
});
export type SkillDraftSummary = z.infer<typeof SkillDraftSummarySchema>;

export const SKILL_DRAFT_CHECK_LEVELS = ["ok", "warning", "error"] as const;
export const SkillDraftCheckLevelSchema = z.enum(SKILL_DRAFT_CHECK_LEVELS);
export type SkillDraftCheckLevel = (typeof SKILL_DRAFT_CHECK_LEVELS)[number];

/**
 * The checks the server runs on every save. An `error` blocks publishing; a `warning` does not
 * (the 12-word match against the source text is one).
 */
export const SKILL_DRAFT_CHECK_IDS = [
  "manifest",
  "skill_md",
  "name",
  "size",
  "tools",
  "samples",
  "source_match",
] as const;
export type SkillDraftCheckId = (typeof SKILL_DRAFT_CHECK_IDS)[number];

/** Words in a row that, found in the untrusted source text too, make a `source_match` warning. */
export const SKILL_DRAFT_SOURCE_MATCH_WORDS = 12;

/** One check's result; `lines` point at the lines it is about, such as matched source text. */
export const SkillDraftCheckSchema = z.object({
  id: z.string().min(1).max(64),
  level: SkillDraftCheckLevelSchema,
  message: z.string().max(500),
  lines: z
    .array(
      z.object({
        path: z.string().max(200),
        line: z.number().int().min(1),
        text: z.string().max(1_000),
      }),
    )
    .max(100)
    .optional(),
});
export type SkillDraftCheck = z.infer<typeof SkillDraftCheckSchema>;
