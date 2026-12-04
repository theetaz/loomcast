import type { ToolRunPayload, ToolRunTarget } from "@loomcast/contracts";
import type { StudioRunRow } from "@loomcast/db";
import type { Transaction } from "../../lib/db";
import { createJobLifecycle, type LifecycleDeps } from "../jobs/lifecycle";
import type { JobsService } from "../jobs/service";

/**
 * What executes the runs Loomcast starts. The studio service inserts the run and calls `enqueue`
 * in the same transaction, and calls `cancel` for a queued or running run.
 * TODO(A): A's `modules/studio/runs.ts` declares this interface; import it from there.
 */
export interface RunExecutor {
  enqueue(
    tx: Transaction,
    run: StudioRunRow,
    target: ToolRunTarget,
  ): Promise<{ jobId: string | null }>;
  cancel(run: StudioRunRow): Promise<void>;
}

/** What the executor needs; `ModuleDeps` has all of it. */
export interface RunExecutorDeps extends LifecycleDeps {
  jobs: Pick<JobsService, "enqueue">;
}

/** The idempotency key of a run's job: enqueueing the same run twice gives the same job. */
export function runJobKey(runId: string): string {
  return `studio.run:${runId}`;
}

/**
 * Runs become `tool.run` jobs (spec 6a). Each run is one job, keyed by the run id, created by the
 * user the run was asked for (a token's own user); the dispatcher hands it to a studio agent that
 * advertises `tool.run` and has a free `tool` slot, on whichever paired Mac is free. A run with no
 * agent online waits as `queued`, with no time limit (decision 21). Progress, the end of the job
 * and its result come back through the job hooks (`jobs/handlers/tool-run.ts`). `cancel` asks for
 * the job to stop: a queued job ends at once, a running one gets `job.cancel` and the agent kills
 * `cm`'s process group.
 */
export function createRunExecutor(deps: RunExecutorDeps): RunExecutor {
  const { jobs } = deps;
  const lifecycle = createJobLifecycle(deps);
  return {
    async enqueue(tx, run, target) {
      if (run.requestedByUser === null) {
        throw new Error("a tool run needs the user it runs for");
      }
      const payload: ToolRunPayload = {
        workspaceId: run.workspaceId,
        studioProjectId: run.studioProjectId,
        runId: run.id,
        tool: run.tool as ToolRunPayload["tool"],
        args: run.args,
        target,
      };
      const { job } = await jobs.enqueue(tx, {
        type: "tool.run",
        payload,
        workspaceId: run.workspaceId,
        idempotencyKey: runJobKey(run.id),
        createdBy: run.requestedByUser,
      });
      return { jobId: job.id };
    },

    async cancel(run) {
      if (run.jobId !== null) {
        await lifecycle.requestCancel(run.jobId);
      }
    },
  };
}
