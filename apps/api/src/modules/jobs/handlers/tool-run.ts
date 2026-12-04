import {
  type JobSummary,
  type JsonObject,
  type StudioRunStatus,
  TERMINAL_STUDIO_RUN_STATUSES,
  ToolRunResultSchema,
} from "@loomcast/contracts";
import { conversations, type JobRow, messages, type StudioRunRow, studioRuns } from "@loomcast/db";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { afterCommit, type Transaction, transaction } from "../../../lib/db";
import { HttpError } from "../../../lib/errors";
import { toMessage } from "../../conversations/service";
import type { ResearchCore } from "../../research/core";
import { isAnalysisRun } from "../../research/studio";
import { createRunRetries, type RunRetries } from "../../studio/retries";
import { type RunStatePatch, type RunsService, runResultData } from "../../studio/runs";
import {
  createStudioService,
  type StudioService,
  type StudioServiceDeps,
} from "../../studio/service";
import type { JobTypeHooks } from "../hooks";
import { createJobsService } from "../service";

/** Most characters of a phase name kept on the run. */
const PHASE_MAX = 64;

const ended = (status: StudioRunStatus) =>
  (TERMINAL_STUDIO_RUN_STATUSES as readonly StudioRunStatus[]).includes(status);

export interface ToolRunHooksDeps extends Omit<StudioServiceDeps, "runExecutor" | "jobs"> {
  /** The studio runs service; by default one built from the other deps. */
  runs?: Pick<RunsService, "findByJob" | "update">;
  /** Automatic retries of failed runs; by default ones that enqueue through the jobs service. */
  retries?: RunRetries;
  /** The app's research core: a succeeded analysis's intel is stored as research. */
  research?: (() => Pick<ResearchCore, "studio">) | undefined;
}

/** What a studio job's result holds for its run. */
type StudioRunResult = { summary: string; data: JsonObject };

export interface StudioRunHooksOptions {
  /** The job type's result schema; a result it refuses leaves the run as it is. */
  result: z.ZodType<StudioRunResult>;
  /**
   * More work in the same transaction once the run succeeded, such as queuing its follow-ups.
   * `run` is the run as it was before it succeeded.
   */
  afterSucceeded?(
    tx: Transaction,
    run: StudioRunRow,
    job: JobRow,
    studio: StudioService,
  ): Promise<void>;
}

/**
 * `tool.run` side effects on the project's run (spec 6e). The run follows its job:
 * - `running`: the run is running on the job's device;
 * - back to `queued` (a lost agent, requeued): the run waits for an agent again;
 * - `failed` or `cancelled`: the job's error is copied and the run ends;
 * - a `status` event: its state and share done become the run's progress;
 * - success: summary, data and the device are stored and the facts in `data` merged into the
 *   source (by the studio service), an analysis's or review's `analysis.intel` is stored as
 *   research (one that does not parse adds the warning `intel_invalid`), and a run asked for in
 *   Chat appends an `event` message to its conversation.
 * The studio service publishes `studio.run.updated` (and the project and source changes) for each
 * change. A run that has ended is never moved again, whatever order the hooks run in.
 */
export function createToolRunHooks(deps: ToolRunHooksDeps): JobTypeHooks {
  return createStudioRunHooks(deps, {
    result: ToolRunResultSchema,
    async afterSucceeded(tx, run, _job, studio) {
      // A succeeded analysis asked to be checked by eye: queue the review on the same Mac.
      const followUps = run.data.followUps;
      if (run.tool === "cm.analyze" && Array.isArray(followUps) && followUps.includes("review")) {
        try {
          await studio.runs.review(
            run.id,
            { kind: "system" },
            { followUp: true, requestedVia: run.requestedVia, conversationId: run.conversationId },
            tx,
          );
        } catch (error) {
          // An archived project or an analysis without its item gets no review; the analysis
          // still succeeds.
          if (!(error instanceof HttpError)) throw error;
          deps.logger.warn({ runId: run.id, err: error }, "the eye review was not queued");
        }
      }
    },
  });
}

/**
 * The hooks every job that runs a studio run shares (`tool.run`, `studio.review`,
 * `studio.run_skill`): the run follows its job, as described above, and fails or is retried
 * automatically by its error kind.
 */
export function createStudioRunHooks(
  deps: ToolRunHooksDeps,
  options: StudioRunHooksOptions,
): JobTypeHooks {
  const { db, bus } = deps;
  const jobsService = createJobsService({ db, bus, clock: deps.clock });
  // Its runs service queues follow-ups (reviews) through the jobs service; tool runs are never
  // started here, so it needs no run executor.
  const studio = createStudioService({ ...deps, jobs: jobsService });
  const runs = deps.runs ?? studio.runs;
  const retries = deps.retries ?? createRunRetries({ jobs: jobsService, runs });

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

  /**
   * Stores a succeeded analysis's intel as research. Answers the warning added to the run when
   * the intel could not be stored, else null.
   */
  async function storeResearch(tx: Transaction, before: StudioRunRow) {
    if (deps.research === undefined || !isAnalysisRun(before)) return null;
    const [run] = await tx.select().from(studioRuns).where(eq(studioRuns.id, before.id));
    if (run === undefined) return null;
    const outcome = await deps.research().studio.ingestRun(tx, run);
    if (outcome === null || !("warning" in outcome)) return null;
    const previous = Array.isArray(run.data.warnings) ? run.data.warnings : [];
    await runs.update(
      run.id,
      { data: runResultData(run.data, { ...run.data, warnings: [...previous, outcome.warning] }) },
      tx,
    );
    return outcome.warning;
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
      const parsed = options.result.safeParse(result);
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
      if (run !== null) {
        if ((await storeResearch(tx, run)) !== null) warnings += 1;
        await options.afterSucceeded?.(tx, run, job, studio);
      }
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
