import {
  isTerminalPlanStepStatus,
  type JobSummary,
  type MessageContent,
  type StopStudioPlanRequest,
  type StudioPlan,
  type StudioPlanStep,
  type StudioPlanStepInput,
  type StudioPlanStepStatus,
  settledPlanStatus,
} from "@loomcast/contracts";
import {
  conversations,
  type Database,
  messages,
  studioArtifacts,
  studioProjects,
  studioRuns,
} from "@loomcast/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import { afterCommit, type Transaction, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
import { toMessage } from "../conversations/service";
import { createStudioChanges } from "./changes";
import type { StudioContext } from "./context";
import { findProjectRow, writableProject } from "./projects";

export interface SetPlanInput {
  goal: string;
  messageId?: string | null;
  /** The chat turn that runs the plan; stopping the plan cancels it. */
  jobId?: string | null;
  steps: readonly StudioPlanStepInput[];
}

export interface UpdatePlanStepInput {
  stepId: string;
  status: StudioPlanStepStatus;
  summary?: string;
  runId?: string;
  artifactIds?: readonly string[];
}

/**
 * The project chat's plan, stored on the project (`studio_projects.plan`). Every change publishes
 * `studio.project.updated`, so the web app redraws the plan live. Steps are validated by the
 * contract (ids, dependencies, no cycles) before they reach here.
 */
export interface PlansService {
  get(studioProjectId: string): Promise<StudioPlan | null>;
  /** Replaces the project's plan; every step starts `queued`. 404 / 409 as `writableProject`. */
  set(studioProjectId: string, input: SetPlanInput): Promise<StudioPlan>;
  /**
   * Moves one step. A step the owner stopped stays `cancelled`. `runId` and `artifactIds` must
   * belong to the project (400 otherwise); 404 for an unknown step, 409 without a plan.
   */
  updateStep(studioProjectId: string, input: UpdatePlanStepInput): Promise<StudioPlan>;
  /**
   * The owner stops one step or the whole plan: queued steps are cancelled at once, running ones
   * marked `cancelRequested` for the studio agent to stop; without `stepId` the plan's chat turn is
   * cancelled too. 409 without a plan.
   */
  stop(studioProjectId: string, input: StopStudioPlanRequest): Promise<StudioPlan>;
}

const noPlan = () => conflict("This project has no plan.", { reason: "no_plan" });

export function createPlansService(
  ctx: StudioContext,
  cancelJob: (jobId: string) => Promise<void>,
): PlansService {
  const { db, changes, clock } = ctx;

  async function save(tx: Transaction, id: string, plan: StudioPlan) {
    await tx.update(studioProjects).set({ plan }).where(eq(studioProjects.id, id));
    await changes.project(tx, id);
  }

  return {
    async get(studioProjectId) {
      const row = await findProjectRow(db, studioProjectId);
      if (row === null) throw notFound("No studio project has that id.");
      return row.plan ?? null;
    },

    async set(studioProjectId, input) {
      return transaction(db, async (tx) => {
        const project = await writableProject(tx, studioProjectId);
        const now = clock.now().toISOString();
        const steps: StudioPlanStep[] = input.steps.map((step) => ({
          id: step.id,
          title: step.title,
          stage: step.stage ?? null,
          kind: step.kind ?? null,
          model: step.model ?? null,
          dependsOn: [...(step.dependsOn ?? [])],
          status: "queued",
          summary: null,
          runId: null,
          artifactIds: [],
          cancelRequested: false,
          startedAt: null,
          finishedAt: null,
        }));
        const plan: StudioPlan = {
          goal: input.goal,
          messageId: input.messageId ?? null,
          jobId: input.jobId ?? null,
          status: "active",
          steps,
          createdAt: now,
          updatedAt: now,
        };
        await save(tx, project.id, plan);
        return plan;
      });
    },

    async updateStep(studioProjectId, input) {
      return transaction(db, async (tx) => {
        const project = await writableProject(tx, studioProjectId);
        const plan = project.plan;
        if (plan == null) throw noPlan();
        const index = plan.steps.findIndex((step) => step.id === input.stepId);
        const current = plan.steps[index];
        if (current === undefined) throw notFound(`The plan has no step "${input.stepId}".`);
        if (input.runId !== undefined) {
          const [run] = await tx
            .select({ id: studioRuns.id })
            .from(studioRuns)
            .where(and(eq(studioRuns.id, input.runId), eq(studioRuns.studioProjectId, project.id)));
          if (run === undefined) {
            throw validationFailed([{ path: "runId", message: "No run with that id here" }]);
          }
        }
        if (input.artifactIds !== undefined && input.artifactIds.length > 0) {
          const found = await tx
            .select({ id: studioArtifacts.id })
            .from(studioArtifacts)
            .where(
              and(
                eq(studioArtifacts.studioProjectId, project.id),
                inArray(studioArtifacts.id, [...input.artifactIds]),
              ),
            );
          if (found.length !== new Set(input.artifactIds).size) {
            throw validationFailed([
              { path: "artifactIds", message: "Every artifact must be one of this project's" },
            ]);
          }
        }
        const now = clock.now().toISOString();
        // A step the owner stopped stays stopped, whatever its worker reports afterwards.
        const stopped = current.status === "cancelled" || current.cancelRequested;
        const status: StudioPlanStepStatus =
          stopped && !isTerminalPlanStepStatus(input.status) ? "cancelled" : input.status;
        const next: StudioPlanStep = {
          ...current,
          status: current.status === "cancelled" ? "cancelled" : status,
          ...(input.summary === undefined ? {} : { summary: input.summary }),
          ...(input.runId === undefined ? {} : { runId: input.runId }),
          ...(input.artifactIds === undefined ? {} : { artifactIds: [...input.artifactIds] }),
          startedAt: current.startedAt ?? (status === "running" ? now : null),
          finishedAt: isTerminalPlanStepStatus(status) ? (current.finishedAt ?? now) : null,
        };
        const steps = plan.steps.map((step, i) => (i === index ? next : step));
        const updated: StudioPlan = {
          ...plan,
          steps,
          status: plan.status === "cancelled" ? "cancelled" : settledPlanStatus(steps),
          updatedAt: now,
        };
        await save(tx, project.id, updated);
        return updated;
      });
    },

    async stop(studioProjectId, input) {
      const { plan, jobId } = await transaction(db, async (tx) => {
        const project = await writableProject(tx, studioProjectId);
        const plan = project.plan;
        if (plan == null) throw noPlan();
        if (input.stepId !== undefined && !plan.steps.some((step) => step.id === input.stepId)) {
          throw notFound(`The plan has no step "${input.stepId}".`);
        }
        const now = clock.now().toISOString();
        const whole = input.stepId === undefined;
        const steps = plan.steps.map((step): StudioPlanStep => {
          if (!whole && step.id !== input.stepId) return step;
          if (isTerminalPlanStepStatus(step.status)) return step;
          // One running step waits for its worker to stop; stopping the plan cancels the turn, so
          // nothing is left to report back and every step ends now.
          if (!whole && step.status === "running") return { ...step, cancelRequested: true };
          return { ...step, status: "cancelled", cancelRequested: true, finishedAt: now };
        });
        const updated: StudioPlan = {
          ...plan,
          steps,
          status: whole ? "cancelled" : settledPlanStatus(steps),
          updatedAt: now,
        };
        await save(tx, project.id, updated);
        return { plan: updated, jobId: whole ? plan.jobId : null };
      });
      if (jobId !== null) {
        await cancelJob(jobId);
      }
      return plan;
    },
  };
}

/** Block on the `event` message that says a chat turn ended with its plan unfinished. */
export const PLAN_END_BLOCK = "studio_plan_end";

/** How a chat turn ended without finishing its plan. */
export interface PlanTurnEnd {
  /** `failed` for a failure, a timeout or an interrupted agent; `cancelled` when it was stopped. */
  status: "failed" | "cancelled";
  /** A short reason, such as `timeout` or `interrupted`. */
  reason: string;
}

/**
 * The plan once its chat turn ended before the plan did: a step a worker was on (`running`, or
 * `waiting_review` at a gate) fails with a summary that says why, a step that had not started is
 * cancelled, and the plan takes the turn's status. Finished steps are kept as they are.
 */
export function closeUnfinishedPlan(plan: StudioPlan, end: PlanTurnEnd, now: string): StudioPlan {
  const steps = plan.steps.map((step): StudioPlanStep => {
    if (isTerminalPlanStepStatus(step.status)) return step;
    if (step.status === "queued") {
      return { ...step, status: "cancelled", finishedAt: now };
    }
    return {
      ...step,
      status: "failed",
      summary: `Stopped: the chat turn ended (${end.reason})`,
      finishedAt: now,
    };
  });
  return { ...plan, steps, status: end.status, updatedAt: now };
}

/** The `event` message that tells the project conversation which steps finished and which did not. */
export function planEndMessage(
  studioProjectId: string,
  jobId: string,
  before: StudioPlan,
  end: PlanTurnEnd,
): MessageContent {
  const name = (step: StudioPlanStep) => `"${step.title}"`;
  const done = before.steps.filter((step) => step.status === "done").map(name);
  const unfinished = before.steps.filter((step) => !isTerminalPlanStepStatus(step.status));
  const parts = [`The chat turn ended (${end.reason}) before the plan finished.`];
  parts.push(done.length === 0 ? "No step was done." : `Done: ${done.join(", ")}.`);
  parts.push(`Not finished: ${unfinished.map(name).join(", ")}.`);
  parts.push("Ask the agent to continue and it picks up from the unfinished steps.");
  return {
    text: parts.join(" "),
    blocks: [
      {
        type: PLAN_END_BLOCK,
        studioProjectId,
        jobId,
        status: end.status,
        unfinishedStepIds: unfinished.map((step) => step.id),
      },
    ],
  };
}

/** The reason a chat turn ended, as `closeUnfinishedPlan` and its message show it. */
export function planTurnEnd(job: Pick<JobSummary, "status" | "error">): PlanTurnEnd | null {
  if (job.status === "cancelled") return { status: "cancelled", reason: "cancelled" };
  if (job.status === "failed") return { status: "failed", reason: job.error?.code ?? "failed" };
  return null;
}

export interface ClosePlanDeps {
  db: Database;
  bus: EventBus;
  clock: Clock;
}

/**
 * Closes the plan a chat turn left behind: when `job` (a `producer.chat` job) ended failed or
 * cancelled and a project's plan is still `active` under that job, the plan is closed as
 * `closeUnfinishedPlan` says, `studio.project.updated` is published, and an `event` message in
 * the turn's conversation (else the project's) says which steps finished and which did not.
 * Idempotent: a plan that is no longer active is left alone. Answers the project id, or null.
 */
export async function closePlanOfJob(
  deps: ClosePlanDeps,
  job: Pick<JobSummary, "id" | "workspaceId" | "conversationId" | "status" | "error">,
): Promise<string | null> {
  const end = planTurnEnd(job);
  if (end === null) return null;
  const changes = createStudioChanges(deps.bus);
  return transaction(deps.db, async (tx) => {
    const [project] = await tx
      .select({
        id: studioProjects.id,
        plan: studioProjects.plan,
        conversationId: studioProjects.conversationId,
      })
      .from(studioProjects)
      .where(
        and(
          eq(studioProjects.workspaceId, job.workspaceId),
          sql`${studioProjects.plan} ->> 'jobId' = ${job.id}`,
          sql`${studioProjects.plan} ->> 'status' = 'active'`,
        ),
      )
      .limit(1)
      .for("update");
    const plan = project?.plan;
    if (
      project === undefined ||
      plan == null ||
      plan.status !== "active" ||
      plan.jobId !== job.id
    ) {
      return null;
    }
    const closed = closeUnfinishedPlan(plan, end, deps.clock.now().toISOString());
    await tx.update(studioProjects).set({ plan: closed }).where(eq(studioProjects.id, project.id));
    await changes.project(tx, project.id);
    const conversationId = job.conversationId ?? project.conversationId;
    if (conversationId !== null) {
      const [message] = await tx
        .insert(messages)
        .values({
          conversationId,
          role: "event",
          jobId: job.id,
          content: planEndMessage(project.id, job.id, plan, end),
        })
        .returning();
      if (message !== undefined) {
        await tx
          .update(conversations)
          .set({ lastMessageAt: message.createdAt })
          .where(eq(conversations.id, conversationId));
        const created = toMessage(message);
        afterCommit(tx, () =>
          deps.bus.publish({ type: "conversation.message.created", payload: { message: created } }),
        );
      }
    }
    return project.id;
  });
}
