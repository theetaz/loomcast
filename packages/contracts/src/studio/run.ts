import { z } from "zod";
import { JobErrorSchema } from "../api/jobs";
import { IdSchema, JsonObjectSchema, TimestampSchema } from "../common";
import { ProgressStepKeySchema } from "../pipeline/progress";
import { ActorRefSchema } from "./actor";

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
  requestedVia: StudioRequestedViaSchema,
  requestedBy: ActorRefSchema,
  /** The conversation it was asked for in, when it was asked for in Chat. */
  conversationId: IdSchema.nullable(),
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
