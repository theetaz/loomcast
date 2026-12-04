import { type JobSummary, researchTaskJobKey } from "@loomcast/contracts";
import { jobs, type ResearchTaskRow } from "@loomcast/db";
import { eq } from "drizzle-orm";
import type { Transaction } from "../../lib/db";
import type { JobsService } from "../jobs/service";
import type { TasksService } from "./tasks";

export interface ResearchRetries {
  /**
   * After the task's job failed: when its error kind is retried automatically
   * (`RESEARCH_TASK_ERROR_RETRIES`: `rate_limited` three attempts, `network` and `item_busy` one
   * more) and attempts are left, the jobs service queues the next attempt of the same task (a new
   * job keyed `research.task:<id>:<attempt>`, held for the kind's delay or the tool's
   * `retryAfterS`), and the task goes back to `queued` with the failure kept. Answers whether it
   * did; when not, the caller fails the task.
   */
  afterFailure(tx: Transaction, task: ResearchTaskRow, failed: JobSummary): Promise<boolean>;
}

export function createResearchRetries(deps: {
  jobs: Pick<JobsService, "scheduleRetry">;
  tasks: Pick<TasksService, "update">;
}): ResearchRetries {
  return {
    async afterFailure(tx, task, failed) {
      if (failed.error === null || task.jobId !== failed.id) return false;
      const [job] = await tx.select().from(jobs).where(eq(jobs.id, failed.id));
      if (job === undefined) return false;
      const attempt = task.attempt + 1;
      const next = await deps.jobs.scheduleRetry(tx, job, {
        attempt: task.attempt,
        idempotencyKey: researchTaskJobKey(task.id, attempt),
      });
      if (next === null) return false;
      await deps.tasks.update(tx, task, {
        status: "queued",
        jobId: next.job.id,
        attempt,
        progress: null,
        error: failed.error,
        startedAt: null,
      });
      return true;
    },
  };
}
