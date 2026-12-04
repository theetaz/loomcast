import { z } from "zod";
import { JobErrorSchema } from "../api/jobs";
import { IdSchema, TimestampSchema } from "../common";
import {
  CmErrorEnvelopeSchema,
  STUDIO_ERROR_KINDS,
  STUDIO_ERROR_RETRIES,
  type StudioErrorKind,
  StudioErrorKindSchema,
  studioRetryDelayMs,
} from "../studio/errors";
import {
  STUDIO_RUN_STATUSES,
  StudioRunDeviceSchema,
  StudioRunProgressSchema,
  type StudioRunStatus,
  StudioRunStatusSchema,
  StudioRunWaitSchema,
  StudioRunWarningSchema,
} from "../studio/run";

// A research task is one unit of research work on a studio Mac: listing a page or extracting a
// post. It follows its `research.run` job exactly as a studio run follows its `tool.run` job
// (queued with a wait reason, running on a device with progress, retried by error kind, final
// states never move), with job keys `research.task:<id>[:<attempt>]`.

/** `list` a page's posts, or `extract` one post's intel and frames. */
export const RESEARCH_TASK_KINDS = ["list", "extract"] as const;
export const ResearchTaskKindSchema = z.enum(RESEARCH_TASK_KINDS);
export type ResearchTaskKind = (typeof RESEARCH_TASK_KINDS)[number];

/** A task's statuses are a run's. */
export const RESEARCH_TASK_STATUSES = STUDIO_RUN_STATUSES;
export const ResearchTaskStatusSchema = StudioRunStatusSchema;
export type ResearchTaskStatus = StudioRunStatus;

/** A task fails and retries by the studio error kinds, with the same delays. */
export const RESEARCH_TASK_ERROR_KINDS = STUDIO_ERROR_KINDS;
export const ResearchTaskErrorKindSchema = StudioErrorKindSchema;
export type ResearchTaskErrorKind = StudioErrorKind;
export const RESEARCH_TASK_ERROR_RETRIES = STUDIO_ERROR_RETRIES;
export const researchRetryDelayMs = studioRetryDelayMs;
export const ResearchCmErrorEnvelopeSchema = CmErrorEnvelopeSchema;

/** Warning codes of a research task the web app words; others are allowed. */
export const RESEARCH_WARNING_CODES = ["sprite_skipped", "ocr_failed", "cleanup_failed"] as const;

/** The idempotency key of a task's job: `research.task:<id>`, then `:<attempt>` for retries. */
export function researchTaskJobKey(taskId: string, attempt = 1): string {
  return attempt <= 1 ? `research.task:${taskId}` : `research.task:${taskId}:${attempt}`;
}

export const ResearchTaskSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  /** The scan it belongs to; null for an extraction asked for from a post or the posts table. */
  scanId: IdSchema.nullable(),
  kind: ResearchTaskKindSchema,
  pageId: IdSchema,
  /** The post an `extract` task works on; null for `list`. */
  postId: IdSchema.nullable(),
  /** For rows, such as "List @mildly.elsewhere" or "Extract 7300…0001". */
  label: z.string().max(200),
  status: ResearchTaskStatusSchema,
  progress: StudioRunProgressSchema.nullable(),
  error: JobErrorSchema.nullable(),
  /** Counts up with each automatic retry and each requeue after a lost lease, from 1. */
  attempt: z.number().int().min(1),
  device: StudioRunDeviceSchema.nullable(),
  /** Why a queued task waits; null unless `queued`. A task over a daily cap waits `backoff`. */
  wait: StudioRunWaitSchema.nullable(),
  warnings: z.array(StudioRunWarningSchema).max(50),
  createdAt: TimestampSchema,
  startedAt: TimestampSchema.nullable(),
  finishedAt: TimestampSchema.nullable(),
});
export type ResearchTask = z.infer<typeof ResearchTaskSchema>;

/** Block on the Chat `event` message that says a research task the conversation asked for ended. */
export const RESEARCH_TASK_END_BLOCK = "research_task_end";

/**
 * `{ type: "research_task_end", taskId, kind, status, pageId, postId }`: the page a `list` task
 * listed, or the page and post an `extract` task extracted, so Chat shows them as cards.
 */
export const ResearchTaskEndBlockSchema = z.object({
  type: z.literal(RESEARCH_TASK_END_BLOCK),
  taskId: IdSchema,
  /** `list` or `extract` today; the graph's tasks (phase 4) add kinds. */
  kind: z.string().min(1).max(40),
  status: ResearchTaskStatusSchema,
  pageId: IdSchema,
  postId: IdSchema.nullable(),
});
export type ResearchTaskEndBlock = z.infer<typeof ResearchTaskEndBlockSchema>;
