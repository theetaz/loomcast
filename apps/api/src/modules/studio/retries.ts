import {
  JOB_PRIORITIES,
  type JobError,
  type JobSummary,
  studioRetryDelayMs,
} from "@loomcast/contracts";
import { type JobRow, jobs, type StudioRunRow } from "@loomcast/db";
import { eq } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import { afterCommit, type Transaction } from "../../lib/db";
import type { JobsService } from "../jobs/service";
import { runJobKey } from "./executor";
import type { RunsService } from "./runs";

/** The idempotency key of a run's job on `attempt` (the first attempt keeps `runJobKey`). */
export function runAttemptJobKey(runId: string, attempt: number): string {
  return attempt <= 1 ? runJobKey(runId) : `${runJobKey(runId)}:${attempt}`;
}

export interface RunRetriesDeps {
  clock: Clock;
  jobs: Pick<JobsService, "enqueue">;
  runs: Pick<RunsService, "update">;
}

export interface RunRetries {
  /**
   * After the run's job failed: when its error kind is retried automatically (`STUDIO_ERROR_RETRIES`)
   * and attempts are left, queues the next attempt of the same run (a new job keyed
   * `studio.run:<runId>:<attempt>`, priority 5, `not_before` after the kind's delay or the tool's
   * `retryAfterS`) and moves the run back to `queued` with the failure kept as its error. Answers
   * whether it did; when not, the caller fails the run.
   */
  afterFailure(tx: Transaction, run: StudioRunRow, failed: JobSummary): Promise<boolean>;
}

/** Automatic retries of studio runs (spec 4c): the same run, a new job, a later start. */
export function createRunRetries(deps: RunRetriesDeps): RunRetries {
  const { clock } = deps;

  return {
    async afterFailure(tx, run, failed) {
      const error: JobError | null = failed.error;
      if (error === null || run.jobId !== failed.id) return false;
      const delayMs = studioRetryDelayMs(error.code, run.attempt, error.retryAfterS);
      if (delayMs === null) return false;
      const [job] = await tx.select().from(jobs).where(eq(jobs.id, failed.id));
      if (job === undefined) return false;
      const attempt = run.attempt + 1;
      const notBefore = new Date(clock.now().getTime() + delayMs);
      const { job: next } = await deps.jobs.enqueue(tx, {
        type: job.type,
        payload: job.payload,
        workspaceId: job.workspaceId,
        conversationId: job.conversationId,
        deviceAffinity: job.deviceAffinity,
        idempotencyKey: runAttemptJobKey(run.id, attempt),
        createdBy: job.createdBy,
      });
      // Set in the same transaction, before `job.enqueued` reaches the dispatcher.
      await tx
        .update(jobs)
        .set({ priority: JOB_PRIORITIES.followUp, notBefore })
        .where(eq(jobs.id, next.id));
      await deps.runs.update(
        run.id,
        { status: "queued", jobId: next.id, attempt, progress: null, error },
        tx,
      );
      return true;
    },
  };
}

/**
 * Lets a run that waits for its retry start now: clears its job's `not_before` and wakes the
 * dispatcher once the transaction commits. Answers false when the job does not wait.
 */
export async function clearRetryWait(
  tx: Transaction,
  bus: EventBus,
  clock: Clock,
  job: JobRow,
): Promise<boolean> {
  if (job.status !== "queued" || job.notBefore === null) return false;
  if (job.notBefore.getTime() <= clock.now().getTime()) return false;
  await tx.update(jobs).set({ notBefore: null }).where(eq(jobs.id, job.id));
  afterCommit(tx, () =>
    bus.publish({
      type: "job.enqueued",
      payload: {
        jobId: job.id,
        type: job.type,
        workspaceId: job.workspaceId,
        deviceAffinity: job.deviceAffinity,
      },
    }),
  );
  return true;
}
