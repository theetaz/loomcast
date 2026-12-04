import {
  type ResearchRunPayload,
  type ResearchRunTarget,
  type ResearchTool,
  researchTaskJobKey,
} from "@loomcast/contracts";
import type { ResearchTaskRow } from "@loomcast/db";
import type { Transaction } from "../../lib/db";
import { createJobLifecycle, type LifecycleDeps } from "../jobs/lifecycle";
import type { JobsService } from "../jobs/service";

/**
 * Turns research tasks into `research.run` jobs (spec 6a). Each attempt of a task is one job, keyed
 * `research.task:<id>[:<attempt>]`; the dispatcher hands it to a studio agent that advertises the
 * research tools and has a free `tool` slot. `cancel` asks the task's job to stop: a queued job
 * ends at once, a running one gets `job.cancel`.
 */
export interface ResearchExecutor {
  enqueue(
    tx: Transaction,
    task: ResearchTaskRow,
    target: ResearchRunTarget,
    options: {
      priority: number;
      notBefore: Date | null;
      createdBy: string;
      /** The Chat conversation that asked for it: told when the task ends. */
      conversationId?: string | null;
    },
  ): Promise<{ jobId: string }>;
  cancel(task: ResearchTaskRow): Promise<void>;
  /** Asks any job to stop (a scan's report job). */
  cancelJob(jobId: string): Promise<void>;
}

export interface ResearchExecutorDeps extends LifecycleDeps {
  jobs: Pick<JobsService, "enqueue">;
}

/** The tool a task of `kind` runs. */
export function toolOf(kind: ResearchTaskRow["kind"]): ResearchTool {
  return kind === "list" ? "cm.research.page" : "cm.extract";
}

export function createResearchExecutor(deps: ResearchExecutorDeps): ResearchExecutor {
  const lifecycle = createJobLifecycle(deps);
  return {
    async enqueue(tx, task, target, options) {
      const payload: ResearchRunPayload = {
        workspaceId: task.workspaceId,
        taskId: task.id,
        tool: toolOf(task.kind),
        args: task.args,
        target,
      };
      const { job } = await deps.jobs.enqueue(tx, {
        type: "research.run",
        payload,
        workspaceId: task.workspaceId,
        conversationId: options.conversationId ?? null,
        idempotencyKey: researchTaskJobKey(task.id, task.attempt),
        createdBy: options.createdBy,
        priority: options.priority,
        notBefore: options.notBefore,
      });
      return { jobId: job.id };
    },

    async cancel(task) {
      if (task.jobId !== null) await lifecycle.requestCancel(task.jobId);
    },

    async cancelJob(jobId) {
      await lifecycle.requestCancel(jobId);
    },
  };
}
