import {
  chatModelLabel,
  isTerminalPlanStepStatus,
  PROGRESS_STEP_LABELS,
  type ProgressStepKey,
  type StudioPlan,
  type StudioPlanStatus,
  type StudioPlanStep,
  type StudioPlanStepStatus,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SquareIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { patchDetail } from "@/features/studio-projects/queries";
import { api, errorMessage } from "@/lib/api";

export const PLAN_STEP_STATUS_LABELS: Record<StudioPlanStepStatus, string> = {
  queued: "Queued",
  running: "Running",
  waiting_review: "Waiting for review",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
  cancelled: "Stopped",
};

export const PLAN_STATUS_LABELS: Record<StudioPlanStatus, string> = {
  active: "In progress",
  done: "Done",
  failed: "Failed",
  cancelled: "Stopped",
};

const STATUS_TONES: Record<StudioPlanStepStatus, string> = {
  queued: "bg-secondary text-text-2",
  running: "bg-status-blue/12 text-status-blue",
  waiting_review: "bg-status-amber/15 text-text-1",
  done: "bg-status-green/12 text-status-green",
  failed: "bg-status-red/12 text-status-red",
  skipped: "bg-secondary text-muted-foreground",
  cancelled: "bg-secondary text-muted-foreground",
};

/** What a step's status reads as: "Stopping…" once the owner asked a running step to stop. */
export function stepStatusLabel(step: Pick<StudioPlanStep, "status" | "cancelRequested">): string {
  if (step.cancelRequested && !isTerminalPlanStepStatus(step.status)) return "Stopping…";
  return PLAN_STEP_STATUS_LABELS[step.status];
}

/** Stops the plan or one step, then keeps the answer on the project. */
function useStopPlan(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (stepId: string | undefined) =>
      api.request("studio.projects.stopPlan", {
        params: { id: projectId },
        body: stepId === undefined ? {} : { stepId },
      }),
    onSuccess: (plan) =>
      patchDetail(queryClient, projectId, (detail) => ({
        ...detail,
        project: { ...detail.project, plan },
      })),
    onError: (error) => toast.error("Couldn't stop the plan", { description: errorMessage(error) }),
  });
}

/**
 * The project chat's plan as a live step list: each step's status, the model doing it and a link
 * to its stage. While the plan runs, the owner can stop one step or the whole plan; each stop asks
 * once more, in place.
 */
export function PlanPanel({
  projectId,
  plan,
  onSelectStage,
  readOnly = false,
}: {
  projectId: string;
  plan: StudioPlan;
  onSelectStage?: ((stage: ProgressStepKey) => void) | undefined;
  readOnly?: boolean;
}) {
  const headingId = useId();
  const stop = useStopPlan(projectId);
  // "plan", a step's id, or null: what the owner is about to stop.
  const [confirming, setConfirming] = useState<string | null>(null);
  const active = plan.status === "active" && !readOnly;
  const done = plan.steps.filter((step) => step.status === "done").length;

  const confirm = (target: string) => {
    setConfirming(null);
    stop.mutate(target === "plan" ? undefined : target);
  };

  return (
    <section
      aria-labelledby={headingId}
      data-slot="chat-plan"
      data-status={plan.status}
      className="shrink-0 border-divider border-b px-(--card-pad) py-2"
    >
      <div className="flex items-center gap-2">
        <h3 id={headingId} className="font-medium text-foreground text-sm">
          Plan
        </h3>
        <span
          className="min-w-0 flex-1 truncate text-muted-foreground text-small"
          title={plan.goal}
        >
          {plan.goal}
        </span>
        <span data-slot="plan-status" className="shrink-0 text-2xs text-text-2">
          {`${PLAN_STATUS_LABELS[plan.status]} · ${done}/${plan.steps.length}`}
        </span>
        {active ? (
          confirming === "plan" ? (
            <span className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="destructive"
                size="xs"
                onClick={() => confirm("plan")}
                disabled={stop.isPending}
              >
                Stop everything
              </Button>
              <Button type="button" variant="ghost" size="xs" onClick={() => setConfirming(null)}>
                Keep going
              </Button>
            </span>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setConfirming("plan")}
              disabled={stop.isPending}
            >
              <SquareIcon aria-hidden="true" />
              Stop plan
            </Button>
          )
        ) : null}
      </div>
      <ScrollArea className="mt-1.5" viewportClassName="max-h-44">
        <ol aria-label="Plan steps" className="flex flex-col gap-1">
          {plan.steps.map((step) => {
            const stoppable =
              active && !isTerminalPlanStepStatus(step.status) && !step.cancelRequested;
            return (
              <li
                key={step.id}
                data-slot="plan-step"
                data-status={step.status}
                className="flex min-h-7 items-center gap-2 rounded-md px-1.5 py-0.5 text-small"
              >
                <span
                  data-slot="plan-step-status"
                  className={cn(
                    "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-2xs",
                    STATUS_TONES[step.status],
                    step.status === "running" && "motion-safe:animate-pulse",
                  )}
                >
                  {stepStatusLabel(step)}
                </span>
                <span
                  className="min-w-0 flex-1 truncate text-foreground"
                  title={step.summary ?? step.title}
                >
                  {step.title}
                </span>
                <span
                  data-slot="plan-step-model"
                  className="inline-flex h-5 shrink-0 items-center rounded-md bg-primary/10 px-1.5 text-2xs text-text-2"
                >
                  {chatModelLabel(step.model ?? "default")}
                </span>
                {step.stage ? (
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="h-5 shrink-0 px-0"
                    aria-label={`Open the ${PROGRESS_STEP_LABELS[step.stage]} stage`}
                    onClick={() => step.stage && onSelectStage?.(step.stage)}
                    disabled={onSelectStage === undefined}
                  >
                    {PROGRESS_STEP_LABELS[step.stage]}
                  </Button>
                ) : null}
                {stoppable ? (
                  confirming === step.id ? (
                    <Button
                      type="button"
                      variant="destructive"
                      size="xs"
                      className="h-5 shrink-0"
                      aria-label={`Confirm stopping ${step.title}`}
                      onClick={() => confirm(step.id)}
                      disabled={stop.isPending}
                    >
                      Stop step
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="shrink-0"
                      aria-label={`Stop ${step.title}`}
                      onClick={() => setConfirming(step.id)}
                      disabled={stop.isPending}
                    >
                      <SquareIcon aria-hidden="true" />
                    </Button>
                  )
                ) : null}
              </li>
            );
          })}
        </ol>
      </ScrollArea>
    </section>
  );
}
