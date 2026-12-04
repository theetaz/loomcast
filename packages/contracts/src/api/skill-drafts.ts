import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { SKILL_CHANGELOG_MAX_LENGTH, SkillFilesSchema, SkillNameSchema } from "../pipeline/skills";
import { STUDIO_LIMITS } from "../studio/limits";
import {
  SkillDraftCheckSchema,
  SkillDraftMakesSchema,
  SkillDraftSchema,
  SkillDraftStatusSchema,
} from "../studio/skill-draft";
import { SkillRefSchema } from "../studio/skill-ref";
import { slugify } from "../util/slug";
import { SkillVersionSummarySchema } from "./skills";

/** Skill names are at most 64 characters (`SKILL_NAME_RE`). */
const SKILL_NAME_MAX_LENGTH = 64;

/**
 * The name the "Create a skill" dialog suggests: `<workspace-slug>-<source-handle>-style`, cut to
 * a valid skill name. Names of drafts start with the workspace's slug, so they never take a name
 * another workspace publishes.
 */
export function defaultSkillDraftName(workspaceSlug: string, sourceHandle: string | null): string {
  const handle = slugify(sourceHandle ?? "", SKILL_NAME_MAX_LENGTH);
  const suffix = handle === "" ? "style" : `${handle}-style`;
  return slugify(`${workspaceSlug}-${suffix}`, SKILL_NAME_MAX_LENGTH);
}

/**
 * `GET /api/workspaces/:workspaceId/skill-drafts`: newest change first. Without `status`, every
 * draft but discarded ones.
 */
export const ListSkillDraftsQuerySchema = z.object({
  status: SkillDraftStatusSchema.optional(),
  studioProjectId: IdSchema.optional(),
});
export type ListSkillDraftsQuery = z.infer<typeof ListSkillDraftsQuerySchema>;

/**
 * `POST /api/workspaces/:workspaceId/skill-drafts`. Either from a project (`studioProjectId`,
 * `makes`, `sourceArtifactIds`): the draft starts `drafting` and an author run is queued; or a
 * fork of a published skill (`basedOn`): the draft starts `ready` with that version's files.
 * The name must be free: not a live draft of this workspace, and not a published skill unless
 * this workspace's own (its name starts with the workspace's slug).
 */
export const CreateSkillDraftRequestSchema = z
  .object({
    name: SkillNameSchema,
    studioProjectId: IdSchema.optional(),
    makes: SkillDraftMakesSchema.optional(),
    sourceArtifactIds: z
      .array(IdSchema)
      .min(1)
      .max(STUDIO_LIMITS.contextArtifacts)
      .refine((ids) => new Set(ids).size === ids.length, { message: "Name each artifact once" })
      .optional(),
    /** Notes for the author. */
    instruction: z.string().trim().min(1).max(STUDIO_LIMITS.instruction).optional(),
    basedOn: SkillRefSchema.optional(),
  })
  .superRefine((request, ctx) => {
    const fromProject =
      request.studioProjectId !== undefined ||
      request.makes !== undefined ||
      request.sourceArtifactIds !== undefined;
    if (fromProject === (request.basedOn !== undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "Draft either from a project's artifacts or from a published skill",
        path: ["basedOn"],
      });
      return;
    }
    if (fromProject) {
      for (const key of ["studioProjectId", "makes", "sourceArtifactIds"] as const) {
        if (request[key] === undefined) {
          ctx.addIssue({
            code: "custom",
            message: "Required for a draft from a project",
            path: [key],
          });
        }
      }
    }
  });
export type CreateSkillDraftRequest = z.infer<typeof CreateSkillDraftRequestSchema>;
export type CreateSkillDraftInput = z.input<typeof CreateSkillDraftRequestSchema>;

/**
 * `PATCH /api/skill-drafts/:id`: replaces the files and/or the name of a `ready` or `failed`
 * draft. A stale `expectedUpdatedAt` answers 409 conflict (reload or overwrite). Invalid
 * `skill.json` answers 422.
 */
export const UpdateSkillDraftRequestSchema = z
  .object({
    expectedUpdatedAt: TimestampSchema,
    name: SkillNameSchema.optional(),
    files: SkillFilesSchema.optional(),
  })
  .refine((update) => update.name !== undefined || update.files !== undefined, {
    message: "Provide at least one field to update",
  });
export type UpdateSkillDraftRequest = z.infer<typeof UpdateSkillDraftRequestSchema>;

/** `POST /api/skill-drafts/:id/revise`: queues an author run that edits the draft. */
export const ReviseSkillDraftRequestSchema = z.object({
  instruction: z.string().trim().min(1).max(STUDIO_LIMITS.instruction),
});
export type ReviseSkillDraftRequest = z.infer<typeof ReviseSkillDraftRequestSchema>;

/** `GET /api/skill-drafts/:id/checks`: `canPublish` is false while any check is an error. */
export const SkillDraftChecksSchema = z.object({
  checks: z.array(SkillDraftCheckSchema),
  canPublish: z.boolean(),
});
export type SkillDraftChecks = z.infer<typeof SkillDraftChecksSchema>;

/**
 * `POST /api/skill-drafts/:id/publish`: publishes as the signed-in person (a new version when the
 * name is already this workspace's skill). Identical files answer the existing version.
 */
export const PublishSkillDraftRequestSchema = z.object({
  changelog: z.string().trim().max(SKILL_CHANGELOG_MAX_LENGTH).optional(),
});
export type PublishSkillDraftRequest = z.infer<typeof PublishSkillDraftRequestSchema>;

export const PublishSkillDraftResponseSchema = z.object({
  draft: SkillDraftSchema,
  version: SkillVersionSummarySchema,
});
export type PublishSkillDraftResponse = z.infer<typeof PublishSkillDraftResponseSchema>;
