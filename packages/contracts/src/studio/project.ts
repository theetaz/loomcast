import { z } from "zod";
import { ItemPreviewSchema } from "../api/content";
import { IdSchema, TimestampSchema } from "../common";
import { PostFormatSchema } from "../enums";
import {
  PROGRESS_STEPS,
  ProgressHealthSchema,
  type ProgressStep,
  type ProgressStepKey,
  ProgressStepKeySchema,
  ProgressStepStatusSchema,
  progressStage,
} from "../pipeline/progress";
import { SkillNameSchema, SkillVersionNumberSchema } from "../pipeline/skills";
import { STUDIO_LIMITS } from "./limits";
import { StudioRunSummarySchema } from "./run";

/**
 * A project is one production, from a base idea to a scheduled post. In code it is always a
 * `studioProject`: "project" is the old name of a workspace in routes and in the bridge.
 */
export const STUDIO_PROJECT_STATUSES = ["active", "done", "archived"] as const;
export const StudioProjectStatusSchema = z.enum(STUDIO_PROJECT_STATUSES);
export type StudioProjectStatus = (typeof STUDIO_PROJECT_STATUSES)[number];

/** Where a project was created: the web app, an MCP client, or a producer session (Chat). */
export const STUDIO_CREATED_VIA = ["ui", "mcp", "producer"] as const;
export const StudioCreatedViaSchema = z.enum(STUDIO_CREATED_VIA);
export type StudioCreatedVia = (typeof STUDIO_CREATED_VIA)[number];

/** A skill by name, at a pinned version or (null) the latest. */
export const SkillRefSchema = z.object({
  name: SkillNameSchema,
  version: SkillVersionNumberSchema.nullable().default(null),
});
export type SkillRef = z.infer<typeof SkillRefSchema>;
export type SkillRefInput = z.input<typeof SkillRefSchema>;

/**
 * Where a stage's status comes from: set in Loomcast (`manual`), or taken from the progress report
 * of the project's primary Library item (`reported`), which then cannot be set by hand.
 */
export const STUDIO_STAGE_STATUS_SOURCES = ["manual", "reported"] as const;
export const StudioStageStatusSourceSchema = z.enum(STUDIO_STAGE_STATUS_SOURCES);
export type StudioStageStatusSource = (typeof STUDIO_STAGE_STATUS_SOURCES)[number];

/** One of the ten production stages (`PROGRESS_STEPS`) of a project, with its assigned skill. */
export const StudioStageSchema = z.object({
  key: ProgressStepKeySchema,
  status: ProgressStepStatusSchema,
  skill: SkillRefSchema.nullable(),
  /** The tool a progress report named for the stage; set only for a reported stage. */
  tool: z.string().max(80).nullable(),
  note: z.string().max(STUDIO_LIMITS.stageNote).nullable(),
  error: z.string().max(STUDIO_LIMITS.stageError).nullable(),
  statusSource: StudioStageStatusSourceSchema,
  startedAt: TimestampSchema.nullable(),
  finishedAt: TimestampSchema.nullable(),
});
export type StudioStage = z.infer<typeof StudioStageSchema>;

/** All ten stages, once each, in `PROGRESS_STEPS` order. */
export const StudioPipelineSchema = z
  .array(StudioStageSchema)
  .length(PROGRESS_STEPS.length)
  .refine((stages) => stages.every((stage, index) => stage.key === PROGRESS_STEPS[index]), {
    message: "List every stage once, in order",
  });

/** A pending, manual stage without a skill. */
export function blankStudioStage(key: ProgressStepKey): StudioStage {
  return {
    key,
    status: "pending",
    skill: null,
    tool: null,
    note: null,
    error: null,
    statusSource: "manual",
    startedAt: null,
    finishedAt: null,
  };
}

/** The pipeline of a new project: ten pending stages. */
export function emptyStudioPipeline(): StudioStage[] {
  return PROGRESS_STEPS.map(blankStudioStage);
}

/** The project's current stage and health, by the same rule as an item's progress. */
export function studioPipelineStage(pipeline: readonly StudioStage[]) {
  return progressStage(
    pipeline.map(
      (stage): ProgressStep => ({
        key: stage.key,
        status: stage.status,
        skill: stage.skill?.name ?? null,
        tool: stage.tool,
        startedAt: stage.startedAt,
        finishedAt: stage.finishedAt,
        note: stage.note,
        error: stage.error,
      }),
    ),
  );
}

const count = z.number().int().min(0);

export const StudioProjectCountsSchema = z.object({
  sources: count,
  runs: count,
  /** Runs queued or running. */
  activeRuns: count,
  artifacts: count,
  notes: count,
  openComments: count,
});
export type StudioProjectCounts = z.infer<typeof StudioProjectCountsSchema>;

/** A project as listed and sent in live events. */
export const StudioProjectSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  title: z.string(),
  /** The base idea, markdown. */
  brief: z.string().nullable(),
  status: StudioProjectStatusSchema,
  pipeline: StudioPipelineSchema,
  /** `studioPipelineStage(pipeline)`. */
  stage: ProgressStepKeySchema,
  health: ProgressHealthSchema,
  /** The recipe the project follows, when one was applied. */
  recipe: SkillRefSchema.nullable(),
  seriesId: IdSchema.nullable(),
  /** Linked Library items; the first is the primary one. */
  itemIds: z.array(IdSchema),
  /** The primary item's post format. */
  format: PostFormatSchema.nullable(),
  /** The primary item's preview, else the newest image artifact. */
  cover: ItemPreviewSchema.nullable(),
  /** Where the work lives on the producer's machine, relative to its repository. */
  localPath: z.string().max(STUDIO_LIMITS.localPath).nullable(),
  /** The Chat conversation it was started from or docked to. */
  conversationId: IdSchema.nullable(),
  counts: StudioProjectCountsSchema,
  /** The newest queued or running run, for the list card. */
  activeRun: StudioRunSummarySchema.nullable(),
  createdVia: StudioCreatedViaSchema,
  createdBy: IdSchema.nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  archivedAt: TimestampSchema.nullable(),
});
export type StudioProject = z.infer<typeof StudioProjectSchema>;
