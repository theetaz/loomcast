import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { ProgressStepKeySchema } from "../pipeline/progress";
import { ChatModelIdSchema, ChatRoutingKindSchema } from "./chat-models";

/**
 * A project's plan: what the project chat's lead session decided to do for one owner message, as
 * steps that run in order of their dependencies. The lead writes it with `studio.set_plan`, the
 * studio agent moves each step through its statuses as workers run, and the web app draws it live
 * in the chat panel and on the stage map. One plan per project: a new plan replaces the old one.
 */
export const STUDIO_PLAN_LIMITS = {
  steps: 20,
  title: 200,
  goal: 500,
  summary: 2_000,
  dependsOn: 20,
  artifacts: 20,
} as const;

/**
 * `queued`: waiting for its dependencies or a worker. `running`: a worker is on it.
 * `waiting_review`: its stage waits at a review gate for the owner. `done`, `failed`, `skipped`
 * and `cancelled` end it.
 */
export const STUDIO_PLAN_STEP_STATUSES = [
  "queued",
  "running",
  "waiting_review",
  "done",
  "failed",
  "skipped",
  "cancelled",
] as const;
export const StudioPlanStepStatusSchema = z.enum(STUDIO_PLAN_STEP_STATUSES);
export type StudioPlanStepStatus = (typeof STUDIO_PLAN_STEP_STATUSES)[number];

export const TERMINAL_PLAN_STEP_STATUSES = [
  "done",
  "failed",
  "skipped",
  "cancelled",
] as const satisfies readonly StudioPlanStepStatus[];

export function isTerminalPlanStepStatus(status: StudioPlanStepStatus): boolean {
  return (TERMINAL_PLAN_STEP_STATUSES as readonly string[]).includes(status);
}

export const STUDIO_PLAN_STATUSES = ["active", "done", "failed", "cancelled"] as const;
export const StudioPlanStatusSchema = z.enum(STUDIO_PLAN_STATUSES);
export type StudioPlanStatus = (typeof STUDIO_PLAN_STATUSES)[number];

/** A step id: short lowercase words joined by hyphens, such as `script` or `voice-take-2`. */
export const PlanStepIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, { message: "Use up to 40 lowercase letters, digits and -" });

/** A step as the lead session writes it. */
export const StudioPlanStepInputSchema = z.object({
  id: PlanStepIdSchema,
  title: z.string().trim().min(1).max(STUDIO_PLAN_LIMITS.title),
  stage: ProgressStepKeySchema.optional().describe("The pipeline stage the step works on."),
  kind: ChatRoutingKindSchema.optional().describe(
    "What the work is, for the routing table: research, script, voice, visuals, 3d, code, render, review or other.",
  ),
  model: ChatModelIdSchema.optional().describe(
    "The model that does the step: the one the owner named, else the routing table's pick for its kind.",
  ),
  dependsOn: z
    .array(PlanStepIdSchema)
    .max(STUDIO_PLAN_LIMITS.dependsOn)
    .optional()
    .describe("Steps that must be done first; steps without unmet dependencies run in parallel."),
});
export type StudioPlanStepInput = z.infer<typeof StudioPlanStepInputSchema>;

export const StudioPlanStepSchema = z.object({
  id: PlanStepIdSchema,
  title: z.string(),
  stage: ProgressStepKeySchema.nullable(),
  kind: ChatRoutingKindSchema.nullable(),
  model: ChatModelIdSchema.nullable(),
  dependsOn: z.array(PlanStepIdSchema),
  status: StudioPlanStepStatusSchema,
  /** What the step made or why it failed, in a few sentences. */
  summary: z.string().max(STUDIO_PLAN_LIMITS.summary).nullable(),
  /** The run recorded for the step's worker. */
  runId: IdSchema.nullable(),
  artifactIds: z.array(IdSchema).max(STUDIO_PLAN_LIMITS.artifacts),
  /** The owner asked to stop the step while it ran; the studio agent stops its worker. */
  cancelRequested: z.boolean(),
  startedAt: TimestampSchema.nullable(),
  finishedAt: TimestampSchema.nullable(),
});
export type StudioPlanStep = z.infer<typeof StudioPlanStepSchema>;

/**
 * Problems with a list of steps: repeated ids, a dependency that is not a step (or the step
 * itself), and dependency cycles. Each problem names the index of the step it is about.
 */
export function planStepProblems(
  steps: readonly { id: string; dependsOn?: readonly string[] | undefined }[],
): { index: number; message: string }[] {
  const problems: { index: number; message: string }[] = [];
  const ids = new Map<string, number>();
  steps.forEach((step, index) => {
    if (ids.has(step.id)) problems.push({ index, message: `Step id "${step.id}" repeats` });
    else ids.set(step.id, index);
  });
  steps.forEach((step, index) => {
    for (const dep of step.dependsOn ?? []) {
      if (dep === step.id) problems.push({ index, message: "A step cannot depend on itself" });
      else if (!ids.has(dep)) problems.push({ index, message: `No step "${dep}" to depend on` });
    }
  });
  if (problems.length > 0) return problems;
  // Kahn's algorithm: whatever is left over sits on a cycle.
  const indegree = new Map(steps.map((step) => [step.id, (step.dependsOn ?? []).length]));
  const ready = steps.filter((step) => (step.dependsOn ?? []).length === 0).map((s) => s.id);
  let seen = 0;
  while (ready.length > 0) {
    const id = ready.pop() as string;
    seen += 1;
    for (const step of steps) {
      if ((step.dependsOn ?? []).includes(id)) {
        const left = (indegree.get(step.id) ?? 0) - 1;
        indegree.set(step.id, left);
        if (left === 0) ready.push(step.id);
      }
    }
  }
  if (seen < steps.length) {
    steps.forEach((step, index) => {
      if ((indegree.get(step.id) ?? 0) > 0) {
        problems.push({ index, message: "The step's dependencies form a cycle" });
      }
    });
  }
  return problems;
}

export const StudioPlanStepsInputSchema = z
  .array(StudioPlanStepInputSchema)
  .min(1)
  .max(STUDIO_PLAN_LIMITS.steps)
  .superRefine((steps, ctx) => {
    for (const problem of planStepProblems(steps)) {
      ctx.addIssue({ code: "custom", message: problem.message, path: [problem.index] });
    }
  });

export const StudioPlanSchema = z.object({
  /** What the owner asked for, in a sentence. */
  goal: z.string().max(STUDIO_PLAN_LIMITS.goal),
  /** The owner's message the plan answers. */
  messageId: IdSchema.nullable(),
  /** The chat turn (`producer.chat` job) that runs the plan; stopping the plan cancels it. */
  jobId: IdSchema.nullable(),
  status: StudioPlanStatusSchema,
  steps: z.array(StudioPlanStepSchema).max(STUDIO_PLAN_LIMITS.steps),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type StudioPlan = z.infer<typeof StudioPlanSchema>;

/** The plan's status once every step has ended, from its steps; `active` while any runs. */
export function settledPlanStatus(steps: readonly StudioPlanStep[]): StudioPlanStatus {
  if (steps.some((step) => !isTerminalPlanStepStatus(step.status))) return "active";
  if (steps.some((step) => step.status === "failed")) return "failed";
  if (steps.length > 0 && steps.every((step) => step.status === "cancelled")) return "cancelled";
  return "done";
}

/** The steps of a plan running on each stage right now, for the stage map's marker. */
export function runningPlanSteps(plan: StudioPlan | null | undefined): StudioPlanStep[] {
  if (plan == null) return [];
  return plan.steps.filter((step) => step.status === "running");
}

/** `POST /api/studio/projects/:id/plan/stop`: the whole plan, or one step with `stepId`. */
export const StopStudioPlanRequestSchema = z.object({ stepId: PlanStepIdSchema.optional() });
export type StopStudioPlanRequest = z.infer<typeof StopStudioPlanRequestSchema>;
