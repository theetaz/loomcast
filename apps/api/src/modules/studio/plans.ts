import {
  isTerminalPlanStepStatus,
  type StopStudioPlanRequest,
  type StudioPlan,
  type StudioPlanStep,
  type StudioPlanStepInput,
  type StudioPlanStepStatus,
  settledPlanStatus,
} from "@loomcast/contracts";
import { studioArtifacts, studioProjects, studioRuns } from "@loomcast/db";
import { and, eq, inArray } from "drizzle-orm";
import { type Transaction, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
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
