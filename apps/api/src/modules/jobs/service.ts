import {
  getJobDefinition,
  IdSchema,
  isJobType,
  JOB_PRIORITIES,
  JobPrioritySchema,
  type JobSummary,
  type JobType,
  type JsonObject,
  parseJobPayload,
  studioRetryDelayMs,
} from "@loomcast/contracts";
import { type Database, type JobRow, jobs } from "@loomcast/db";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import { type Clock, systemClock } from "../../lib/clock";
import { afterCommit, type Executor } from "../../lib/db";
import { validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";

export const IDEMPOTENCY_KEY_MAX_LENGTH = 255;

export interface EnqueueInput {
  type: JobType;
  /** Validated against the registry schema of `type`; the parsed value is stored. */
  payload: unknown;
  workspaceId: string;
  conversationId?: string | null;
  /** Only this studio agent may run the job (conversation session affinity). */
  deviceAffinity?: string | null;
  /** Repeating a key for the same `createdBy` returns the first job instead of a new one. */
  idempotencyKey?: string | null;
  createdBy: string;
  /**
   * Claim order, lower first (`JOB_PRIORITIES`): `interactive` (the default) for what a person
   * or a chat turn asked for, `followUp` for automatic retries and chained reviews, `batch` for
   * research listing and extraction.
   */
  priority?: number;
  /** Not claimed before this time: an automatic retry's backoff. */
  notBefore?: Date | null;
}

export interface EnqueueResult {
  job: JobRow;
  /** False when an earlier job with the same idempotency key was returned. */
  created: boolean;
}

export interface RetryInput {
  /** The attempt that failed, counting from 1 (the run's attempt, not the job's). */
  attempt: number;
  /** Idempotency key of the new job, such as `studio.run:<runId>:<attempt + 1>`. */
  idempotencyKey: string;
  /** The new job's payload; defaults to the failed job's. */
  payload?: unknown;
  /** Who queues it; defaults to the failed job's creator. */
  createdBy?: string;
}

export interface JobsService {
  /**
   * Validates the job against the registry and inserts it as `queued` on `tx`, or returns the
   * existing job when `idempotencyKey` was used before by the same user. A new job publishes
   * `job.enqueued` once `tx` commits (see `transaction` in `lib/db`).
   *
   * Throws an `HttpError` (400 `validation_failed`) for an unknown type or an invalid payload.
   */
  enqueue(tx: Executor, input: EnqueueInput): Promise<EnqueueResult>;
  /** A job by id, or null. */
  get(id: string, executor?: Executor): Promise<JobRow | null>;
  /**
   * Clears the `not_before` of a queued job so the next dispatch round may claim it ("Try now"),
   * and wakes the dispatcher once `tx` commits. Null when the job is not queued or was not held.
   */
  releaseNow(tx: Executor, id: string): Promise<JobRow | null>;
  /**
   * Queues the next attempt of a job that failed with a studio error kind the server retries
   * (`STUDIO_ERROR_RETRIES`: `rate_limited`, `network`, `item_busy`): a new job of the same
   * type, workspace, conversation and device affinity, priority `followUp`, held until now plus
   * `studioRetryDelayMs(code, attempt, error.retryAfterS)`. Null when the job has no error, the
   * kind never retries or its attempts are used up. A repeated key answers the job queued first.
   */
  scheduleRetry(tx: Executor, failed: JobRow, input: RetryInput): Promise<EnqueueResult | null>;
}

export function toJobSummary(row: JobRow): JobSummary {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    workspaceId: row.workspaceId,
    conversationId: row.conversationId,
    claimedByDevice: row.claimedByDevice,
    attempt: row.attempt,
    maxAttempts: row.maxAttempts,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    cancelRequestedAt: row.cancelRequestedAt?.toISOString() ?? null,
  };
}

export function createJobsService(deps: {
  db: Database;
  bus: EventBus;
  clock?: Clock;
}): JobsService {
  const { db, bus } = deps;
  const clock = deps.clock ?? systemClock;

  const service: JobsService = {
    async enqueue(tx, input) {
      if (!isJobType(input.type)) {
        throw validationFailed([{ path: "type", message: "Unknown job type" }]);
      }
      const parsed = parseJobPayload(input.type, input.payload);
      if (!parsed.success) {
        throw validationFailed(
          issueDetails(parsed.error).map((issue) => ({
            ...issue,
            path: issue.path === "" ? "payload" : `payload.${issue.path}`,
          })),
          "The job payload is not valid.",
        );
      }
      const priority = input.priority ?? JOB_PRIORITIES.interactive;
      if (!JobPrioritySchema.safeParse(priority).success) {
        throw validationFailed([{ path: "priority", message: "Must be an integer from 0 to 100" }]);
      }
      const key = input.idempotencyKey ?? null;
      if (key !== null && (key.length === 0 || key.length > IDEMPOTENCY_KEY_MAX_LENGTH)) {
        throw validationFailed([
          {
            path: "idempotencyKey",
            message: `Must be 1 to ${IDEMPOTENCY_KEY_MAX_LENGTH} characters`,
          },
        ]);
      }

      const [inserted] = await tx
        .insert(jobs)
        .values({
          type: input.type,
          payload: parsed.data as JsonObject,
          workspaceId: input.workspaceId,
          conversationId: input.conversationId ?? null,
          deviceAffinity: input.deviceAffinity ?? null,
          idempotencyKey: key,
          priority,
          notBefore: input.notBefore ?? null,
          maxAttempts: getJobDefinition(input.type).retry.maxAttempts,
          createdBy: input.createdBy,
        })
        .onConflictDoNothing({
          target: [jobs.createdBy, jobs.idempotencyKey],
          where: sql`${jobs.idempotencyKey} is not null`,
        })
        .returning();

      if (inserted !== undefined) {
        afterCommit(tx, () =>
          bus.publish({
            type: "job.enqueued",
            payload: {
              jobId: inserted.id,
              type: inserted.type,
              workspaceId: inserted.workspaceId,
              deviceAffinity: inserted.deviceAffinity,
            },
          }),
        );
        return { job: inserted, created: true };
      }

      // Only a matching idempotency key can conflict, so the earlier job exists and is visible.
      const [existing] = await tx
        .select()
        .from(jobs)
        .where(and(eq(jobs.createdBy, input.createdBy), eq(jobs.idempotencyKey, key ?? "")))
        .limit(1);
      if (existing === undefined) {
        throw new Error("idempotent job conflict without an existing job");
      }
      return { job: existing, created: false };
    },

    async releaseNow(tx, id) {
      if (!IdSchema.safeParse(id).success) {
        return null;
      }
      const [row] = await tx
        .update(jobs)
        .set({ notBefore: null })
        .where(and(eq(jobs.id, id), eq(jobs.status, "queued"), isNotNull(jobs.notBefore)))
        .returning();
      if (row === undefined) {
        return null;
      }
      afterCommit(tx, () =>
        bus.publish({
          type: "job.enqueued",
          payload: {
            jobId: row.id,
            type: row.type,
            workspaceId: row.workspaceId,
            deviceAffinity: row.deviceAffinity,
          },
        }),
      );
      return row;
    },

    async scheduleRetry(tx, failed, input) {
      const error = failed.error;
      if (error === null) {
        return null;
      }
      const delayMs = studioRetryDelayMs(error.code, input.attempt, error.retryAfterS);
      if (delayMs === null) {
        return null;
      }
      return service.enqueue(tx, {
        type: failed.type,
        payload: input.payload ?? failed.payload,
        workspaceId: failed.workspaceId,
        conversationId: failed.conversationId,
        deviceAffinity: failed.deviceAffinity,
        idempotencyKey: input.idempotencyKey,
        createdBy: input.createdBy ?? failed.createdBy,
        priority: JOB_PRIORITIES.followUp,
        notBefore: new Date(clock.now().getTime() + delayMs),
      });
    },

    async get(id, executor = db) {
      if (!IdSchema.safeParse(id).success) {
        return null;
      }
      const [row] = await executor.select().from(jobs).where(eq(jobs.id, id)).limit(1);
      return row ?? null;
    },
  };
  return service;
}
