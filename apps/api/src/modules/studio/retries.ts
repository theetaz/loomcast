import type { JobSummary } from "@loomcast/contracts";
import { jobs, type StudioRunRow } from "@loomcast/db";
import { eq } from "drizzle-orm";
import type { Transaction } from "../../lib/db";
import type { JobsService } from "../jobs/service";
import { runJobKey } from "./executor";
import type { RunsService } from "./runs";

/** The idempotency key of a run's job on `attempt` (the first attempt keeps `runJobKey`). */
export function runAttemptJobKey(runId: string, attempt: number): string {
  return attempt <= 1 ? runJobKey(runId) : `${runJobKey(runId)}:${attempt}`;
}

export interface RunRetriesDeps {
  jobs: Pick<JobsService, "scheduleRetry">;
  runs: Pick<RunsService, "update">;
}

export interface RunRetries {
  /**
   * After the run's job failed: when its error kind is retried automatically (`STUDIO_ERROR_RETRIES`)
   * and attempts are left, the jobs service queues the next attempt of the same run
   * (`jobs.scheduleRetry`: a new job keyed `studio.run:<runId>:<attempt>`, priority 5, `not_before`
   * after the kind's delay or the tool's `retryAfterS`), and the run goes back to `queued` with the
   * failure kept as its error. Answers whether it did; when not, the caller fails the run.
   *
   * This is the only automatic retry of a studio error kind: the job lifecycle never requeues
   * one at once (only `agent_lost` and `upload_failed` go straight back to the queue).
   */
  afterFailure(tx: Transaction, run: StudioRunRow, failed: JobSummary): Promise<boolean>;
}

/** Automatic retries of studio runs (spec 4c): the same run, a new job, a later start. */
export function createRunRetries(deps: RunRetriesDeps): RunRetries {
  return {
    async afterFailure(tx, run, failed) {
      if (failed.error === null || run.jobId !== failed.id) return false;
      const [job] = await tx.select().from(jobs).where(eq(jobs.id, failed.id));
      if (job === undefined) return false;
      const attempt = run.attempt + 1;
      const next = await deps.jobs.scheduleRetry(tx, job, {
        attempt: run.attempt,
        idempotencyKey: runAttemptJobKey(run.id, attempt),
      });
      if (next === null) return false;
      await deps.runs.update(
        run.id,
        { status: "queued", jobId: next.job.id, attempt, progress: null, error: failed.error },
        tx,
      );
      return true;
    },
  };
}
