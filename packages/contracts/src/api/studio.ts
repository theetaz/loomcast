import { z } from "zod";
import { IdSchema, JsonObjectSchema } from "../common";
import { PostFormatSchema } from "../enums";
import { ProgressStepKeySchema, ProgressStepStatusSchema } from "../pipeline/progress";
import { StudioArtifactRoleSchema, StudioArtifactSchema } from "../studio/artifact";
import { STUDIO_COMMENT_TARGETS, StudioCommentSchema } from "../studio/comment";
import { STUDIO_LIMITS } from "../studio/limits";
import { StudioNoteSchema } from "../studio/note";
import { SkillRefSchema, StudioProjectSchema } from "../studio/project";
import { StudioRunFollowUpSchema, StudioRunSchema } from "../studio/run";
import { StudioSourceSchema } from "../studio/source";
import { StudioStageReviewSchema } from "../studio/stage-review";
import { checkToolArgs, RunnableToolSchema } from "../studio/tools";
import { StudioSourceUrlSchema } from "../util/source-url";
import { utf8ByteLength } from "../util/utf8";
import { checkUploadFile, UploadFileFields, UploadInstructionsSchema } from "./assets";
import { OffsetPageQuerySchema } from "./common";
import { ContentItemSchema } from "./content";

const text = (max: number) => z.string().trim().min(1).max(max);

export const StudioProjectTitleSchema = text(STUDIO_LIMITS.title);
export const StudioBriefSchema = z.string().trim().max(STUDIO_LIMITS.brief);

/** The project list's status filter; `all` includes archived projects. Default `active`. */
export const STUDIO_PROJECT_STATUS_FILTERS = ["active", "done", "archived", "all"] as const;
export const StudioProjectStatusFilterSchema = z.enum(STUDIO_PROJECT_STATUS_FILTERS);
export type StudioProjectStatusFilter = (typeof STUDIO_PROJECT_STATUS_FILTERS)[number];

/** Columns the project list sorts by; `title` ascending, `-title` descending. */
export const STUDIO_PROJECT_SORT_KEYS = ["title", "stage", "created", "updated"] as const;
export const STUDIO_PROJECT_SORTS = STUDIO_PROJECT_SORT_KEYS.flatMap(
  (key) => [key, `-${key}`] as const,
);
export type StudioProjectSort = (typeof STUDIO_PROJECT_SORTS)[number];
/** Most recently updated first. */
export const DEFAULT_STUDIO_PROJECT_SORT: StudioProjectSort = "-updated";

/**
 * `GET /api/workspaces/:workspaceId/studio/projects`: numbered pages. `q` searches titles and
 * briefs; `stage` keeps projects whose current stage it is.
 */
export const PageStudioProjectsQuerySchema = OffsetPageQuerySchema.extend({
  q: z.string().trim().min(1).max(STUDIO_LIMITS.search).optional(),
  status: StudioProjectStatusFilterSchema.optional(),
  stage: ProgressStepKeySchema.optional(),
  sort: z.enum(STUDIO_PROJECT_SORTS).optional(),
});
export type PageStudioProjectsQuery = z.infer<typeof PageStudioProjectsQuerySchema>;

/** A public post link (`isStudioSourceUrl`); the server stores it normalised. */
export const StudioLinkSourceInputSchema = z.strictObject({ url: StudioSourceUrlSchema });
/** A ready `reference_media` asset of the workspace, uploaded first through `assets.createUpload`. */
export const StudioUploadSourceInputSchema = z.strictObject({
  assetId: IdSchema,
  title: text(STUDIO_LIMITS.sourceTitle),
});
export const StudioItemSourceInputSchema = z.strictObject({ itemId: IdSchema });
export const StudioReferenceSourceInputSchema = z.strictObject({ kbEntryId: IdSchema });

/** `studio.sources.create`: exactly one of a link, an upload, a Library item or a reference. */
export const CreateStudioSourceRequestSchema = z.union([
  StudioLinkSourceInputSchema,
  StudioUploadSourceInputSchema,
  StudioItemSourceInputSchema,
  StudioReferenceSourceInputSchema,
]);
export type CreateStudioSourceRequest = z.infer<typeof CreateStudioSourceRequestSchema>;

/**
 * Creates a project with ten pending stages. A `source` is added with it (no run starts); a
 * `skill` fills the stages it declares and becomes the recipe; `itemId` links a Library item.
 */
export const CreateStudioProjectRequestSchema = z.object({
  title: StudioProjectTitleSchema,
  brief: StudioBriefSchema.optional(),
  seriesId: IdSchema.optional(),
  source: z.union([StudioLinkSourceInputSchema, StudioUploadSourceInputSchema]).optional(),
  skill: SkillRefSchema.optional(),
  itemId: IdSchema.optional(),
});
export type CreateStudioProjectRequest = z.infer<typeof CreateStudioProjectRequestSchema>;
export type CreateStudioProjectInput = z.input<typeof CreateStudioProjectRequestSchema>;

/** Changes a project. Archiving has its own route; a done project can go back to active. */
export const UpdateStudioProjectRequestSchema = z
  .object({
    title: StudioProjectTitleSchema.optional(),
    brief: StudioBriefSchema.nullable().optional(),
    status: z.enum(["active", "done"]).optional(),
    seriesId: IdSchema.nullable().optional(),
    recipe: SkillRefSchema.nullable().optional(),
  })
  .refine((update) => Object.values(update).some((value) => value !== undefined), {
    message: "Provide at least one field to update",
  });
export type UpdateStudioProjectRequest = z.infer<typeof UpdateStudioProjectRequestSchema>;

/** One stage's change; fields left out stay as they are. */
export const StudioStageUpdateSchema = z.object({
  key: ProgressStepKeySchema,
  status: ProgressStepStatusSchema.optional(),
  skill: SkillRefSchema.nullable().optional(),
  note: z.string().trim().max(STUDIO_LIMITS.stageNote).nullable().optional(),
});
export type StudioStageUpdate = z.infer<typeof StudioStageUpdateSchema>;

/**
 * `PUT /api/studio/projects/:id/pipeline`: changes some stages. Setting the status of a stage
 * whose status is reported is refused with `409 conflict`.
 */
export const SetStudioPipelineRequestSchema = z.object({
  stages: z
    .array(StudioStageUpdateSchema)
    .min(1)
    .max(10)
    .refine((stages) => new Set(stages.map((stage) => stage.key)).size === stages.length, {
      message: "Each stage may appear once",
    }),
});
export type SetStudioPipelineRequest = z.infer<typeof SetStudioPipelineRequestSchema>;

/**
 * Starts a tool run (`queued` until a studio agent takes it). Only a runnable tool
 * (`RUNNABLE_TOOLS`) can be started, and `args` are checked against its schema. `sourceId` names
 * the source a tool that takes one runs on; `stage` defaults to the tool's own stage.
 */
export const CreateStudioRunRequestSchema = z
  .object({
    tool: RunnableToolSchema,
    args: JsonObjectSchema.optional(),
    sourceId: IdSchema.optional(),
    stage: ProgressStepKeySchema.optional(),
    /**
     * Makes the request safe to send twice: the second answer is the run the first made. Unique
     * per project.
     */
    clientRequestId: IdSchema.optional(),
    /** Runs to queue when this one succeeds: `review` after `cm.analyze` only. */
    followUps: z.array(StudioRunFollowUpSchema).max(1).optional(),
    /** The run this one runs again ("Run again"); a run of the same project. */
    retryOf: IdSchema.optional(),
  })
  .superRefine((request, ctx) => {
    checkToolArgs(request.tool, request.args, ctx);
    if (request.followUps?.includes("review") && request.tool !== "cm.analyze") {
      ctx.addIssue({
        code: "custom",
        message: "Only an analysis can be checked by eye",
        path: ["followUps"],
      });
    }
  });
export type CreateStudioRunRequest = z.infer<typeof CreateStudioRunRequestSchema>;
export type CreateStudioRunInput = z.input<typeof CreateStudioRunRequestSchema>;

/**
 * The run a request made, or (`reused`) the run already queued or running with the same tool and
 * args on the same source, or the run an earlier request with the same `clientRequestId` made.
 * `201` for a new run, `200` for a reused one.
 */
export const CreateStudioRunResponseSchema = z.object({
  run: StudioRunSchema,
  reused: z.boolean(),
});
export type CreateStudioRunResponse = z.infer<typeof CreateStudioRunResponseSchema>;

/** What a skill must produce to run on a stage in the app (phase 2 runs text stages only). */
export const TEXT_SKILL_OUTPUT_TYPES = ["script", "ideas", "analysis", "research"] as const;
/** The stages a skill run may write for. */
export const TEXT_STAGES = ["idea", "research", "script"] as const;

/** Text artifacts a skill run reads by default when the request names none. */
export const DEFAULT_SKILL_RUN_CONTEXT_ROLES = [
  "analysis.workflow",
  "analysis.script",
  "analysis.video",
  "decode.transcript",
] as const;

/**
 * `studio.skillRuns.create`: runs a text stage's skill (`purpose: "stage"`) on the project's
 * artifacts. Only a skill that produces text (`script`, `ideas`, `analysis`, `research`) runs
 * here; any other answers 422. `contextArtifactIds` must be the project's; left out, the server
 * picks the pinned artifacts and the newest of `DEFAULT_SKILL_RUN_CONTEXT_ROLES`.
 */
export const CreateStudioSkillRunRequestSchema = z.object({
  purpose: z.literal("stage"),
  stage: ProgressStepKeySchema,
  skill: SkillRefSchema,
  instruction: z.string().trim().min(1).max(STUDIO_LIMITS.instruction).optional(),
  contextArtifactIds: z
    .array(IdSchema)
    .max(STUDIO_LIMITS.contextArtifacts)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Name each artifact once" })
    .optional(),
});
export type CreateStudioSkillRunRequest = z.infer<typeof CreateStudioSkillRunRequestSchema>;
export type CreateStudioSkillRunInput = z.input<typeof CreateStudioSkillRunRequestSchema>;

/**
 * `studio.artifacts.createText`: a text artifact written in the app, such as an edited script
 * version (`script.draft`, origin `user`). It goes at the next `position` of its role, so
 * versions are never overwritten. `basedOn` names the version it was edited from.
 */
export const CreateStudioTextArtifactRequestSchema = z.object({
  role: StudioArtifactRoleSchema,
  /** The pipeline stage it belongs to; default the stage its role implies. */
  stage: ProgressStepKeySchema.optional(),
  title: text(STUDIO_LIMITS.artifactTitle),
  text: z.string().refine((value) => utf8ByteLength(value) <= STUDIO_LIMITS.artifactText, {
    message: `An artifact's text is at most ${STUDIO_LIMITS.artifactText} bytes`,
  }),
  basedOn: IdSchema.optional(),
});
export type CreateStudioTextArtifactRequest = z.infer<typeof CreateStudioTextArtifactRequestSchema>;

/**
 * `studio.artifacts.toLibrary`: makes a draft Library item from a `video` or `image` artifact,
 * pointing at the same stored object, and links it to the project. Nothing is scheduled.
 */
export const CreateStudioLibraryItemRequestSchema = z.object({
  format: PostFormatSchema,
  title: text(STUDIO_LIMITS.artifactTitle),
});
export type CreateStudioLibraryItemRequest = z.infer<typeof CreateStudioLibraryItemRequestSchema>;

/** `GET /api/studio/runs/:id`: the run, its artifacts and the last lines of its log. */
export const StudioRunDetailSchema = z.object({
  run: StudioRunSchema,
  artifacts: z.array(StudioArtifactSchema),
  log: z.array(z.string()).max(STUDIO_LIMITS.logLines),
});
export type StudioRunDetail = z.infer<typeof StudioRunDetailSchema>;

/**
 * Starts uploading a file to a project (a `studio` asset, at most 500 MB). PUT the bytes with the
 * returned instructions, then finalize the artifact.
 */
export const CreateStudioArtifactUploadRequestSchema = z
  .object({
    title: text(STUDIO_LIMITS.artifactTitle).optional(),
    /** The pipeline stage the file belongs to; default none. */
    stage: ProgressStepKeySchema.optional(),
    filename: UploadFileFields.filename,
    mime: UploadFileFields.mime,
    bytes: UploadFileFields.bytes,
    sha256: UploadFileFields.sha256,
  })
  .superRefine((upload, ctx) => checkUploadFile({ ...upload, kind: "studio" }, ctx));
export type CreateStudioArtifactUploadRequest = z.infer<
  typeof CreateStudioArtifactUploadRequestSchema
>;

/** The artifact and where to PUT its bytes; `upload` is null when the bytes are already stored. */
export const StudioArtifactUploadSchema = z.object({
  artifact: StudioArtifactSchema,
  upload: UploadInstructionsSchema.nullable(),
});
export type StudioArtifactUpload = z.infer<typeof StudioArtifactUploadSchema>;

export const UpdateStudioArtifactRequestSchema = z
  .object({
    title: text(STUDIO_LIMITS.artifactTitle).optional(),
    pinned: z.boolean().optional(),
  })
  .refine((update) => update.title !== undefined || update.pinned !== undefined, {
    message: "Provide at least one field to update",
  });
export type UpdateStudioArtifactRequest = z.infer<typeof UpdateStudioArtifactRequestSchema>;

export const StudioNoteBodySchema = z.string().max(STUDIO_LIMITS.note);

export const CreateStudioNoteRequestSchema = z.object({
  title: text(STUDIO_LIMITS.noteTitle).nullable().optional(),
  bodyMd: StudioNoteBodySchema,
  pinned: z.boolean().optional(),
});
export type CreateStudioNoteRequest = z.infer<typeof CreateStudioNoteRequestSchema>;

export const UpdateStudioNoteRequestSchema = z
  .object({
    title: text(STUDIO_LIMITS.noteTitle).nullable().optional(),
    bodyMd: StudioNoteBodySchema.optional(),
    pinned: z.boolean().optional(),
  })
  .refine((update) => Object.values(update).some((value) => value !== undefined), {
    message: "Provide at least one field to update",
  });
export type UpdateStudioNoteRequest = z.infer<typeof UpdateStudioNoteRequestSchema>;

/** A comment's target: the project (no id), a stage (its key) or a row of the project (its id). */
export const StudioCommentTargetInputSchema = z
  .object({
    type: z.enum(STUDIO_COMMENT_TARGETS),
    id: z.string().min(1).max(64).nullable().optional(),
  })
  .superRefine((target, ctx) => {
    const id = target.id ?? null;
    if (target.type === "project" && id !== null) {
      ctx.addIssue({ code: "custom", message: "A project comment has no target id", path: ["id"] });
    } else if (target.type === "stage" && !ProgressStepKeySchema.safeParse(id).success) {
      ctx.addIssue({ code: "custom", message: "Name the stage, such as research", path: ["id"] });
    } else if (
      target.type !== "project" &&
      target.type !== "stage" &&
      !IdSchema.safeParse(id).success
    ) {
      ctx.addIssue({ code: "custom", message: `Give the ${target.type}'s id`, path: ["id"] });
    }
  });
export type StudioCommentTargetInput = z.infer<typeof StudioCommentTargetInputSchema>;

export const CreateStudioCommentRequestSchema = z.object({
  target: StudioCommentTargetInputSchema,
  body: text(STUDIO_LIMITS.comment),
});
export type CreateStudioCommentRequest = z.infer<typeof CreateStudioCommentRequestSchema>;

/**
 * `studio.reviews.request`: asks the owner to review a stage before the producer moves on. The
 * stage becomes active and shows as awaiting review. A stage with an open review has that review
 * asked again (its summary and artifacts replaced); after a decision a new round starts.
 * `artifactIds` must be artifacts of the project.
 */
export const RequestStudioReviewRequestSchema = z.object({
  stage: ProgressStepKeySchema,
  summary: text(STUDIO_LIMITS.reviewSummary),
  artifactIds: z
    .array(IdSchema)
    .max(STUDIO_LIMITS.reviewArtifacts)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Name each artifact once" })
    .default([]),
});
export type RequestStudioReviewRequest = z.infer<typeof RequestStudioReviewRequestSchema>;
export type RequestStudioReviewInput = z.input<typeof RequestStudioReviewRequestSchema>;

/** `studio.reviews.approve`: the stage is done (unless reported); an optional note says why. */
export const ApproveStudioReviewRequestSchema = z.object({
  note: z.string().trim().max(STUDIO_LIMITS.reviewNote).optional(),
});
export type ApproveStudioReviewRequest = z.infer<typeof ApproveStudioReviewRequestSchema>;

/** `studio.reviews.requestChanges`: the stage goes back to active; the note says what to change. */
export const RequestStudioChangesRequestSchema = z.object({
  note: text(STUDIO_LIMITS.reviewNote),
});
export type RequestStudioChangesRequest = z.infer<typeof RequestStudioChangesRequestSchema>;

/**
 * `GET /api/studio/projects/:id`: everything on the project page. `runs` holds the newest
 * `STUDIO_LIMITS.runsPerDetail`; artifacts come without their text.
 */
export const StudioProjectDetailSchema = z.object({
  project: StudioProjectSchema,
  sources: z.array(StudioSourceSchema),
  runs: z.array(StudioRunSchema),
  artifacts: z.array(StudioArtifactSchema),
  notes: z.array(StudioNoteSchema),
  comments: z.array(StudioCommentSchema),
  /** Every stage review, newest first. */
  reviews: z.array(StudioStageReviewSchema),
  items: z.array(ContentItemSchema),
});
export type StudioProjectDetail = z.infer<typeof StudioProjectDetailSchema>;
