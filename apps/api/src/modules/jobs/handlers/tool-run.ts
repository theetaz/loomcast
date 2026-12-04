import {
  type JobSummary,
  type StudioRunStatus,
  TERMINAL_STUDIO_RUN_STATUSES,
  ToolRunResultSchema,
} from "@loomcast/contracts";
import { conversations, messages, type StudioRunRow, studioRuns } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterCommit, type Transaction, transaction } from "../../../lib/db";
import { toMessage } from "../../conversations/service";
import { createRunRetries, type RunRetries } from "../../studio/retries";
import { type RunStatePatch, type RunsService, runResultData } from "../../studio/runs";
import { createStudioService, type StudioServiceDeps } from "../../studio/service";
import type { JobTypeHooks } from "../hooks";
import { createJobsService } from "../service";

/** Most characters of a phase name kept on the run. */
const PHASE_MAX = 64;

const ended = (status: StudioRunStatus) =>
  (TERMINAL_STUDIO_RUN_STATUSES as readonly StudioRunStatus[]).includes(status);

export interface ToolRunHooksDeps extends Omit<StudioServiceDeps, "runExecutor"> {
  /** The studio runs service; by default one built from the other deps. */
  runs?: Pick<RunsService, "findByJob" | "update">;
  /** Automatic retries of failed runs; by default ones that enqueue through the jobs service. */
  retries?: RunRetries;
}

/**
 * `tool.run` side effects on the project's run (spec 6e). The run follows its job:
 * - `running`: the run is running on the job's device;
 * - back to `queued` (a lost agent, requeued): the run waits for an agent again;
 * - `failed` or `cancelled`: the job's error is copied and the run ends;
 * - a `status` event: its state and share done become the run's progress;
 * - success: summary, data and the device are stored and the facts in `data` merged into the
 *   source (by the studio service), and a run asked for in Chat appends an `event` message to its
 *   conversation.
 * The studio service publishes `studio.run.updated` (and the project and source changes) for each
 * change. A run that has ended is never moved again, whatever order the hooks run in.
 */
export function createToolRunHooks(deps: ToolRunHooksDeps): JobTypeHooks {
  const { db, bus } = deps;
  // Moving a run never enqueues a job, so this service needs no run executor.
  const runs = deps.runs ?? createStudioService(deps).runs;
  const retries =
    deps.retries ??
    createRunRetries({ clock: deps.clock, jobs: createJobsService({ db, bus }), runs });

  /** Applies `patch` to the job's run while the run has not ended. */
  async function follow(
    tx: Transaction,
    jobId: string,
    patch: (run: StudioRunRow) => RunStatePatch | null,
  ): Promise<StudioRunRow | null> {
    const found = await runs.findByJob(jobId, tx);
    if (found === null) {
      return null;
    }
    // Locked until the transaction ends, so a hook running at the same time sees the change.
    const [run] = await tx
      .select()
      .from(studioRuns)
      .where(eq(studioRuns.id, found.id))
      .for("update");
    if (run === undefined || ended(run.status)) {
      return null;
    }
    const change = patch(run);
    if (change === null) {
      return null;
    }
    await runs.update(run.id, change, tx);
    return run;
  }

  /** Tells the conversation a run asked for in Chat has finished. */
  async function announce(
    tx: Transaction,
    conversationId: string,
    jobId: string,
    summary: string,
  ): Promise<void> {
    const [message] = await tx
      .insert(messages)
      .values({
        conversationId,
        role: "event",
        jobId,
        content: { text: `${summary} Open the project.` },
      })
      .returning();
    if (message === undefined) {
      return;
    }
    await tx
      .update(conversations)
      .set({ lastMessageAt: message.createdAt })
      .where(eq(conversations.id, conversationId));
    const created = toMessage(message);
    afterCommit(tx, () =>
      bus.publish({ type: "conversation.message.created", payload: { message: created } }),
    );
  }

  function statusPatch(job: JobSummary, run: StudioRunRow): RunStatePatch | null {
    switch (job.status) {
      case "running":
        return run.status === "queued"
          ? {
              status: "running",
              deviceId: job.claimedByDevice,
              ...(job.startedAt === null ? {} : { startedAt: new Date(job.startedAt) }),
            }
          : null;
      case "queued":
        // The lease expired and the job was requeued: the run waits for an agent again, on its
        // next attempt.
        return run.status === "running" && run.jobId === job.id
          ? { status: "queued", progress: null, attempt: run.attempt + 1 }
          : null;
      case "failed":
      case "cancelled":
        return {
          status: job.status,
          error: job.error,
          ...(job.finishedAt === null ? {} : { finishedAt: new Date(job.finishedAt) }),
        };
      default:
        // `dispatched` changes nothing a person sees; success is handled in `onSucceeded`.
        return null;
    }
  }

  return {
    async onEvent(tx, job, event) {
      if (event.kind !== "status") {
        return;
      }
      const { state, progress } = event.data;
      await follow(tx, job.id, () => ({
        progress: {
          phase: state.slice(0, PHASE_MAX),
          ...(progress === undefined ? {} : { fraction: progress }),
        },
      }));
    },

    async onSucceeded(tx, job, result) {
      const parsed = ToolRunResultSchema.safeParse(result);
      if (!parsed.success) {
        return;
      }
      const { summary, data } = parsed.data;
      let warnings = 0;
      const run = await follow(tx, job.id, (current) => {
        const merged = runResultData(current.data, data);
        warnings = Array.isArray(merged.warnings) ? merged.warnings.length : 0;
        return {
          status: "succeeded",
          summary,
          data: merged,
          error: null,
          deviceId: job.claimedByDevice,
        };
      });
      if (run?.conversationId != null) {
        const note =
          warnings === 0
            ? ""
            : ` It finished with ${warnings} warning${warnings === 1 ? "" : "s"}.`;
        await announce(tx, run.conversationId, job.id, `${summary}${note}`);
      }
    },

    async onStatusChanged(job) {
      await transaction(db, async (tx) => {
        if (job.status === "failed") {
          const found = await runs.findByJob(job.id, tx);
          if (found !== null) {
            const [run] = await tx
              .select()
              .from(studioRuns)
              .where(eq(studioRuns.id, found.id))
              .for("update");
            if (
              run !== undefined &&
              !ended(run.status) &&
              (await retries.afterFailure(tx, run, job))
            ) {
              return;
            }
          }
        }
        await follow(tx, job.id, (run) => statusPatch(job, run));
      });
    },
  };
}
