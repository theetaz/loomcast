import {
  type JobError,
  RESEARCH_TASK_END_BLOCK,
  type ResearchExtractStatus,
  ResearchRunResultSchema,
  type ResearchTaskEndBlock,
  type StudioRunStatus,
  type StudioRunWarning,
  TERMINAL_STUDIO_RUN_STATUSES,
} from "@loomcast/contracts";
import {
  conversations,
  type Database,
  messages,
  type ResearchTaskRow,
  researchAccounts,
  researchPostIntel,
  researchTasks,
  researchVideos,
} from "@loomcast/db";
import { and, eq, inArray } from "drizzle-orm";
import type { CapacityReader, Presence } from "../../../deps";
import type { EventBus } from "../../../lib/bus";
import type { Clock } from "../../../lib/clock";
import { afterCommit, type Transaction, transaction } from "../../../lib/db";
import type { Logger } from "../../../lib/logger";
import type { AssetsService } from "../../assets/service";
import { toMessage } from "../../conversations/service";
import { createKbService } from "../../kb/service";
import { createResearchCore, type ResearchCore } from "../../research/core";
import { createResearchRetries, type ResearchRetries } from "../../research/retries";
import type { TaskPatch } from "../../research/tasks";
import type { JobTypeHooks } from "../hooks";
import { createJobsService } from "../service";

/** Most characters of a phase name kept on the task. */
const PHASE_MAX = 64;

/** Error kinds that mean the post itself cannot be read: final, and kept on the post. */
const UNAVAILABLE = ["login_required", "private_or_removed", "geo_blocked"] as const;
type Unavailable = (typeof UNAVAILABLE)[number];

const ended = (status: StudioRunStatus) =>
  (TERMINAL_STUDIO_RUN_STATUSES as readonly StudioRunStatus[]).includes(status);

export interface ResearchRunHooksDeps {
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  assets: AssetsService;
  presence?: Presence | undefined;
  capacity?: CapacityReader | undefined;
  /** The app's research core; by default one built from these deps (no official listing). */
  research?: (() => ResearchCore) | undefined;
  retries?: ResearchRetries | undefined;
}

/** What a hook needs of a job: its id and the conversation that asked for its task. */
interface JobRef {
  id: string;
  conversationId: string | null;
}

/** Warnings of `a` and `b`, one per code, `b` winning. */
function mergeWarnings(a: readonly StudioRunWarning[], b: readonly StudioRunWarning[]) {
  const byCode = new Map<string, StudioRunWarning>();
  for (const warning of [...a, ...b]) byCode.set(warning.code, warning);
  return [...byCode.values()].slice(0, 50);
}

/**
 * `research.run` side effects on its research task (spec 12b, B): the task follows its job as a
 * studio run follows `tool.run`:
 * - `running`: the task runs on the job's device; an extraction's post is `running`;
 * - back to `queued` (a lost agent, requeued): the task waits again, on its next attempt;
 * - a `status` event: its state and share done become the task's progress;
 * - `failed`: retried by error kind (`createResearchRetries`), else the task fails with the
 *   job's error; a listing's page keeps the error, an extraction's post is `failed`, and
 *   `login_required`, `private_or_removed` and `geo_blocked` mark the post unavailable for good;
 * - `cancelled`: the task ends and its post goes back to `none`;
 * - success: warnings and the device are stored; an extraction without stored intel fails its
 *   post with `output_missing`.
 * A task asked for in Chat appends an `event` message to its conversation when it ends. A task
 * that has ended is never moved again; scans advance from every end (`tasks.onEnded`).
 */
export function createResearchRunHooks(deps: ResearchRunHooksDeps): JobTypeHooks {
  const { db, bus, clock } = deps;
  const jobsService = createJobsService({ db, bus, clock });
  let built: ResearchCore | null = null;
  const research = (): ResearchCore => {
    if (deps.research !== undefined) return deps.research();
    built ??= createResearchCore({
      db,
      bus,
      clock,
      logger: deps.logger,
      assets: deps.assets,
      jobs: jobsService,
      kb: createKbService({ db, bus, jobs: jobsService }),
      presence: deps.presence,
      capacity: deps.capacity,
    });
    return built;
  };
  let retries: ResearchRetries | null = deps.retries ?? null;
  const retriesOf = () => {
    retries ??= createResearchRetries({ jobs: jobsService, tasks: research().tasks });
    return retries;
  };

  /** The job's task, locked, while it has not ended and the job is its current one. */
  async function lockedTask(tx: Transaction, jobId: string): Promise<ResearchTaskRow | null> {
    const found = await research().tasks.findByJob(jobId, tx);
    if (found === null) return null;
    const [task] = await tx
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.id, found.id))
      .for("update");
    return task === undefined || ended(task.status) ? null : task;
  }

  /**
   * Tells the task's conversation it has ended, with a `research_task_end` block naming the page
   * and post so Chat shows them as cards.
   */
  async function announce(tx: Transaction, job: JobRef, task: ResearchTaskRow, text: string) {
    if (job.conversationId === null) return;
    const block: ResearchTaskEndBlock = {
      type: RESEARCH_TASK_END_BLOCK,
      taskId: task.id,
      kind: task.kind,
      status: task.status,
      pageId: task.accountId,
      postId: task.videoId,
    };
    const [message] = await tx
      .insert(messages)
      .values({
        conversationId: job.conversationId,
        role: "event",
        jobId: job.id,
        content: { text, blocks: [block] },
      })
      .returning();
    if (message === undefined) return;
    await tx
      .update(conversations)
      .set({ lastMessageAt: message.createdAt })
      .where(eq(conversations.id, job.conversationId));
    const created = toMessage(message);
    afterCommit(tx, () =>
      bus.publish({ type: "conversation.message.created", payload: { message: created } }),
    );
  }

  async function setPost(
    tx: Transaction,
    videoId: string | null,
    set: Partial<typeof researchVideos.$inferInsert>,
    only?: ResearchExtractStatus[],
  ) {
    if (videoId === null) return;
    await tx
      .update(researchVideos)
      .set(set)
      .where(
        only === undefined
          ? eq(researchVideos.id, videoId)
          : and(eq(researchVideos.id, videoId), inArray(researchVideos.extractStatus, only)),
      );
    await research().posts.announce(tx, [videoId]);
  }

  async function end(
    tx: Transaction,
    task: ResearchTaskRow,
    job: JobRef,
    patch: TaskPatch,
    note: string,
  ) {
    const core = research();
    const updated = await core.tasks.update(tx, task, {
      ...patch,
      progress: null,
      finishedAt: clock.now(),
    });
    await announce(tx, job, updated, `${task.label}: ${note}`);
    await core.tasks.onEnded?.(tx, updated);
  }

  async function fail(tx: Transaction, task: ResearchTaskRow, job: JobRef, error: JobError) {
    const now = clock.now();
    if (task.kind === "list") {
      await tx
        .update(researchAccounts)
        .set({ listError: error })
        .where(eq(researchAccounts.id, task.accountId));
      await research().pages.announce(tx, [task.accountId]);
    } else {
      const unavailable = (UNAVAILABLE as readonly string[]).includes(error.code)
        ? (error.code as Unavailable)
        : null;
      await setPost(tx, task.videoId, {
        extractStatus: "failed",
        extractError: error,
        ...(unavailable === null ? {} : { availability: unavailable, checkedAt: now }),
      });
    }
    await end(
      tx,
      task,
      job,
      { status: "failed", error },
      `failed (${error.code}). ${error.message}`.slice(0, 500),
    );
  }

  return {
    async onEvent(tx, job, event) {
      if (event.kind !== "status") return;
      const task = await lockedTask(tx, job.id);
      if (task === null) return;
      const { state, progress } = event.data;
      await research().tasks.update(tx, task, {
        progress: {
          phase: state.slice(0, PHASE_MAX),
          ...(progress === undefined ? {} : { fraction: progress }),
        },
      });
    },

    async onSucceeded(tx, job, result) {
      const parsed = ResearchRunResultSchema.safeParse(result);
      if (!parsed.success) return;
      const task = await lockedTask(tx, job.id);
      if (task === null) return;
      const { summary, warnings } = parsed.data;
      if (task.kind === "extract" && task.videoId !== null) {
        const [intel] = await tx
          .select({ videoId: researchPostIntel.videoId })
          .from(researchPostIntel)
          .where(eq(researchPostIntel.videoId, task.videoId));
        if (intel === undefined) {
          const error: JobError = {
            code: "output_missing",
            message: "The extraction finished without sending the post's intel.",
            retryable: true,
          };
          await fail(tx, task, job, error);
          return;
        }
        await setPost(tx, task.videoId, { extractStatus: "done", extractError: null });
      }
      await end(
        tx,
        task,
        job,
        {
          status: "succeeded",
          error: null,
          warnings: mergeWarnings(task.warnings, warnings),
          deviceId: job.claimedByDevice,
        },
        summary,
      );
    },

    async onStatusChanged(job) {
      await transaction(db, async (tx) => {
        const task = await lockedTask(tx, job.id);
        if (task === null || task.jobId !== job.id) return;
        switch (job.status) {
          case "running": {
            if (task.status !== "queued") return;
            await research().tasks.update(tx, task, {
              status: "running",
              deviceId: job.claimedByDevice,
              startedAt: job.startedAt === null ? clock.now() : new Date(job.startedAt),
            });
            if (task.kind === "extract")
              await setPost(tx, task.videoId, { extractStatus: "running" }, ["queued"]);
            return;
          }
          case "queued": {
            // The lease expired and the job was requeued: the task waits on its next attempt.
            if (task.status !== "running") return;
            await research().tasks.update(tx, task, {
              status: "queued",
              progress: null,
              attempt: task.attempt + 1,
            });
            if (task.kind === "extract")
              await setPost(tx, task.videoId, { extractStatus: "queued" }, ["running"]);
            return;
          }
          case "failed": {
            const error = job.error ?? {
              code: "cm_failed",
              message: "The research job failed.",
              retryable: false,
            };
            if (await retriesOf().afterFailure(tx, task, job)) {
              if (task.kind === "extract")
                await setPost(tx, task.videoId, { extractStatus: "queued" });
              return;
            }
            await fail(tx, task, job, error);
            return;
          }
          case "cancelled": {
            if (task.kind === "extract") {
              await setPost(tx, task.videoId, { extractStatus: "none" }, ["queued", "running"]);
            }
            await end(
              tx,
              task,
              job,
              {
                status: "cancelled",
                error: job.error ?? {
                  code: "cancelled",
                  message: "The task was cancelled.",
                  retryable: true,
                },
              },
              "cancelled.",
            );
            return;
          }
          default:
            return;
        }
      });
    },
  };
}
