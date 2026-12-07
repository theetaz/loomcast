import { z } from "zod";
import { JobErrorSchema } from "../api/jobs";
import { IdSchema, JsonObjectSchema, TimestampSchema } from "../common";
import { ProgressStepKeySchema } from "../pipeline/progress";
import { ActorRefSchema } from "./actor";
import { ChatModelIdSchema } from "./chat-models";
import { SkillRefSchema } from "./skill-ref";

/**
 * A run is one execution of a tool on a project or one of its sources.
 * - `queued`: waiting for a studio agent with a free `tool` slot (no time limit in phase 1).
 * - `running`: an agent took it and reports progress.
 * - `succeeded`, `failed`, `cancelled`: final.
 */
export const STUDIO_RUN_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export const StudioRunStatusSchema = z.enum(STUDIO_RUN_STATUSES);
export type StudioRunStatus = (typeof STUDIO_RUN_STATUSES)[number];

/** Runs that can still change. */
export const ACTIVE_STUDIO_RUN_STATUSES = [
  "queued",
  "running",
] as const satisfies readonly StudioRunStatus[];

/** Runs that never change again. */
export const TERMINAL_STUDIO_RUN_STATUSES = [
  "succeeded",
  "failed",
  "cancelled",
] as const satisfies readonly StudioRunStatus[];

export function isActiveStudioRunStatus(status: StudioRunStatus): boolean {
  return (ACTIVE_STUDIO_RUN_STATUSES as readonly StudioRunStatus[]).includes(status);
}

/**
 * `agent`: Loomcast queued a `tool.run` job and a studio agent ran it. `external`: an agent outside
 * Loomcast ran the tool itself and recorded the run through MCP (`studio.record_run`).
 */
export const STUDIO_RUN_EXECUTORS = ["agent", "external"] as const;
export const StudioRunExecutorSchema = z.enum(STUDIO_RUN_EXECUTORS);
export type StudioRunExecutor = (typeof STUDIO_RUN_EXECUTORS)[number];

/** Where a run was asked for: the web app, a Chat conversation, or an MCP client. */
export const STUDIO_REQUESTED_VIA = ["ui", "chat", "mcp"] as const;
export const StudioRequestedViaSchema = z.enum(STUDIO_REQUESTED_VIA);
export type StudioRequestedVia = (typeof STUDIO_REQUESTED_VIA)[number];

/**
 * What a run does.
 * - `tool`: one runnable tool (`cm.download`, `cm.decode`, `cm.analyze`) as a `tool.run` job.
 * - `review`: the eye review of an analysis, a `studio.review` job on the Mac that holds it. Its
 *   `tool` is `STUDIO_REVIEW_TOOL` and `parentRunId` names the analysis run it checks.
 * - `skill`: a skill run on the project's artifacts, a `studio.run_skill` job. Its `tool` is
 *   `STUDIO_SKILL_TOOL` and `skill` names the skill.
 */
export const STUDIO_RUN_KINDS = ["tool", "review", "skill"] as const;
export const StudioRunKindSchema = z.enum(STUDIO_RUN_KINDS);
export type StudioRunKind = (typeof STUDIO_RUN_KINDS)[number];

/** The `tool` stored on a run of kind `review`. */
export const STUDIO_REVIEW_TOOL = "studio.review";
/** The `tool` stored on a run of kind `skill`. */
export const STUDIO_SKILL_TOOL = "studio.run_skill";
/** The row label of a review run. */
export const STUDIO_REVIEW_LABEL = "Eye review";

/**
 * Runs a finished analysis can chain on success: `review` queues the eye review on the same Mac.
 * Sent as `followUps` on `studio.runs.create` and `studio.run_tool`; kept server-side.
 */
export const STUDIO_RUN_FOLLOW_UPS = ["review"] as const;
export const StudioRunFollowUpSchema = z.enum(STUDIO_RUN_FOLLOW_UPS);
export type StudioRunFollowUp = (typeof STUDIO_RUN_FOLLOW_UPS)[number];

/**
 * Why a queued run waits.
 * - `no_agent`: no studio Mac is online.
 * - `no_capable_agent`: a Mac is online but cannot run this job type or tool.
 * - `busy`: every capable Mac is busy; `ahead` counts older queued jobs of the class.
 * - `device_offline`: the run is tied to one Mac (`deviceId`, `deviceName`), which is offline.
 * - `device_busy`: the run is tied to one Mac, which is busy; `ahead` as for `busy`.
 * - `backoff`: an automatic retry waits until `retryAt`.
 */
export const STUDIO_WAIT_REASONS = [
  "no_agent",
  "no_capable_agent",
  "busy",
  "device_offline",
  "device_busy",
  "backoff",
] as const;
export const StudioWaitReasonSchema = z.enum(STUDIO_WAIT_REASONS);
export type StudioWaitReason = (typeof STUDIO_WAIT_REASONS)[number];

/** Why a queued run waits, with what the row says about it. Null for any other status. */
export const StudioRunWaitSchema = z.object({
  reason: StudioWaitReasonSchema,
  deviceId: IdSchema.optional(),
  deviceName: z.string().max(100).optional(),
  /** Older queued jobs of the same class (or for the same Mac) ahead of this one. */
  ahead: z.number().int().min(0).optional(),
  /** When a `backoff` retry is due. */
  retryAt: TimestampSchema.optional(),
});
export type StudioRunWait = z.infer<typeof StudioRunWaitSchema>;

/** The studio Mac that took a run, for the device chip. */
export const StudioRunDeviceSchema = z.object({
  id: IdSchema,
  name: z.string(),
  online: z.boolean(),
});
export type StudioRunDevice = z.infer<typeof StudioRunDeviceSchema>;

/**
 * An optional step that failed while the run still produced what it must, such as
 * `stems_failed` (see `STUDIO_WARNING_CODES`). Kept in the run's `data.warnings`.
 */
export const StudioRunWarningSchema = z.object({
  code: z.string().min(1).max(64),
  message: z.string().max(300),
});
export type StudioRunWarning = z.infer<typeof StudioRunWarningSchema>;

/** A tool name as stored on a run, such as `cm.analyze`. */
export const StudioRunToolSchema = z.string().min(1).max(80);

/**
 * How far a running tool is. `phase` is the tool's own word for its step ("transcribe");
 * `fraction` (0 to 1) is set when the tool knows how far it is overall.
 */
export const StudioRunProgressSchema = z.object({
  phase: z.string().max(64),
  done: z.number().int().min(0).optional(),
  total: z.number().int().min(0).optional(),
  fraction: z.number().min(0).max(1).optional(),
});
export type StudioRunProgress = z.infer<typeof StudioRunProgressSchema>;

export const StudioRunSchema = z.object({
  id: IdSchema,
  studioProjectId: IdSchema,
  workspaceId: IdSchema,
  kind: StudioRunKindSchema,
  sourceId: IdSchema.nullable(),
  /** The stage the run is filed under. */
  stage: ProgressStepKeySchema.nullable(),
  tool: StudioRunToolSchema,
  /** For buttons and rows, such as "Analyse". */
  toolLabel: z.string(),
  args: JsonObjectSchema,
  executor: StudioRunExecutorSchema,
  status: StudioRunStatusSchema,
  progress: StudioRunProgressSchema.nullable(),
  summary: z.string().nullable(),
  /** Small facts the tool reported, such as `durationMs`, `shots`, `reviewed` and `cmItem`. */
  data: JsonObjectSchema,
  error: JobErrorSchema.nullable(),
  jobId: IdSchema.nullable(),
  /** The studio agent's device that ran it. */
  deviceId: IdSchema.nullable(),
  /** The device that took it, by name; null before an agent took it and for external runs. */
  device: StudioRunDeviceSchema.nullable(),
  /** The skill a `skill` run runs; null for any other kind. */
  skill: SkillRefSchema.nullable(),
  /** Why a queued run waits; null unless `queued`. */
  wait: StudioRunWaitSchema.nullable(),
  /** Counts up with each automatic retry and each requeue after a lost lease, from 1. */
  attempt: z.number().int().min(1),
  /** The run this one runs again ("Run again"). */
  retryOf: IdSchema.nullable(),
  /** The run this one follows: the analysis a review checks. */
  parentRunId: IdSchema.nullable(),
  /** Optional steps that failed while the run succeeded; empty when there were none. */
  warnings: z.array(StudioRunWarningSchema).max(50),
  requestedVia: StudioRequestedViaSchema,
  requestedBy: ActorRefSchema,
  /** The conversation it was asked for in, when it was asked for in Chat. */
  conversationId: IdSchema.nullable(),
  /**
   * The chat model that did the work (a `CHAT_MODELS` id, such as `fable-5.2`), for a run a
   * project chat recorded for a delegated step. Optional until every server sends it.
   */
  model: ChatModelIdSchema.nullable().optional(),
  artifactCount: z.number().int().min(0),
  createdAt: TimestampSchema,
  startedAt: TimestampSchema.nullable(),
  finishedAt: TimestampSchema.nullable(),
});
export type StudioRun = z.infer<typeof StudioRunSchema>;

/** The part of a run a project card shows, such as "cm analyze · 62%". */
export const StudioRunSummarySchema = StudioRunSchema.pick({
  id: true,
  studioProjectId: true,
  sourceId: true,
  stage: true,
  tool: true,
  toolLabel: true,
  executor: true,
  status: true,
  progress: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
});
export type StudioRunSummary = z.infer<typeof StudioRunSummarySchema>;
