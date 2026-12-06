import {
  chatModelLabel,
  latestStudioReviews,
  PROGRESS_STEP_LABELS,
  type ProgressStepKey,
  type ProgressStepStatus,
  runningPlanSteps,
  type StudioPlan,
  type StudioStage,
  type StudioStageReview,
} from "@loomcast/contracts";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { CheckIcon, EyeIcon, MinusIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { REVIEW_STATE_LABELS, STAGE_STATUS_LABELS } from "./format";
import { connectorFilled, type StageNodeState, stageNodeState } from "./stage-map";

/** A stage's status mark: hollow, accent (pulsing only with motion), green check, red, dash. */
export function StageMark({
  status,
  size = "sm",
}: {
  status: ProgressStepStatus;
  size?: "sm" | "md";
}) {
  const base = cn(
    "flex shrink-0 items-center justify-center rounded-full",
    size === "md" ? "size-6" : "size-4",
  );
  const icon = size === "md" ? "size-3.5" : "size-3";
  if (status === "done") {
    return (
      <span aria-hidden="true" className={cn(base, "bg-status-green text-white")}>
        <CheckIcon className={icon} strokeWidth={3} />
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span aria-hidden="true" className={cn(base, "bg-status-red text-white")}>
        <XIcon className={icon} strokeWidth={3} />
      </span>
    );
  }
  if (status === "skipped") {
    return (
      <span
        aria-hidden="true"
        className={cn(base, "border-[1.5px] border-muted-foreground/40 border-dashed")}
      >
        <MinusIcon className={cn(icon, "text-muted-foreground")} />
      </span>
    );
  }
  if (status === "active") {
    return (
      <span aria-hidden="true" className={cn(base, "relative bg-status-blue/15")}>
        <span className="absolute inset-1 rounded-full bg-status-blue/40 motion-safe:animate-ping" />
        <span
          className={cn("rounded-full bg-status-blue", size === "md" ? "size-2.5" : "size-2")}
        />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={cn(base, "border-[1.5px] border-muted-foreground/50")} />
  );
}

/** A stage that waits for the owner's review: an amber eye, whatever its status. */
export function ReviewMark({ size = "sm" }: { size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-status-amber text-white",
        size === "md" ? "size-6" : "size-4",
      )}
    >
      <EyeIcon className={size === "md" ? "size-3.5" : "size-2.5"} strokeWidth={3} />
    </span>
  );
}

/** A node's mark: the review eye while a review waits, else the status mark. */
export function NodeMark({ state }: { state: StageNodeState }) {
  return state === "review" ? <ReviewMark size="md" /> : <StageMark status={state} size="md" />;
}

/** What a node is called: the stage, its status, a waiting review, and the current stage. */
export function stageNodeLabel(
  stage: Pick<StudioStage, "key" | "status">,
  review: Pick<StudioStageReview, "state"> | null,
): string {
  const waiting = review?.state === "requested";
  return `${PROGRESS_STEP_LABELS[stage.key]}, ${STAGE_STATUS_LABELS[stage.status]}${
    waiting ? `, ${REVIEW_STATE_LABELS.requested.toLowerCase()}` : ""
  }`;
}

export interface StageMapProps {
  pipeline: readonly StudioStage[];
  /** The project's current stage. */
  current: ProgressStepKey;
  /** The stage open below the map. */
  selected: ProgressStepKey;
  onSelect: (key: ProgressStepKey) => void;
  /** The project's stage reviews; a stage whose newest one is open waits for the owner. */
  reviews?: readonly StudioStageReview[];
  /** The id of the stage view the nodes open, for `aria-controls`; absent when it is not shown. */
  controls?: string | undefined;
  /** The project chat's plan: a stage a worker is busy on shows "running: <model>". */
  plan?: StudioPlan | null | undefined;
}

/** Per stage, the models of the plan's steps running on it now, such as "Fable 5.2". */
export function runningModelsByStage(
  plan: StudioPlan | null | undefined,
): Map<ProgressStepKey, string[]> {
  const byStage = new Map<ProgressStepKey, string[]>();
  for (const step of runningPlanSteps(plan)) {
    if (step.stage === null) continue;
    const label = chatModelLabel(step.model ?? "default");
    const list = byStage.get(step.stage) ?? [];
    if (!list.includes(label)) list.push(label);
    byStage.set(step.stage, list);
  }
  return byStage;
}

/**
 * The ten stages as nodes on one line, joined by connectors that fill as the work passes each
 * stage. A node shows its status (done, active, failed, skipped, pending) or an amber eye while
 * a review waits. Selecting a node opens that stage below; the map is one tab stop and the arrow
 * keys, Home and End move the selection. Narrow screens scroll it sideways with the selected
 * stage in view.
 */
export function StageMap({
  pipeline,
  current,
  selected,
  onSelect,
  reviews = [],
  controls,
  plan,
}: StageMapProps) {
  const latest = latestStudioReviews(reviews);
  const running = runningModelsByStage(plan);
  const refs = useRef(new Map<ProgressStepKey, HTMLButtonElement>());

  useEffect(() => {
    refs.current.get(selected)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected]);

  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = pipeline.length - 1;
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? Math.min(last, index + 1)
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? Math.max(0, index - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    const stage = pipeline[next];
    if (!stage) return;
    onSelect(stage.key);
    refs.current.get(stage.key)?.focus();
  };

  return (
    <nav aria-label="Stage map" data-slot="stage-map" className="rounded-xl bg-card shadow-card">
      <ScrollArea orientation="horizontal" className="max-w-full" viewportClassName="px-2 py-2">
        <div
          role="tablist"
          aria-label="Stages"
          aria-orientation="horizontal"
          className="flex w-full min-w-[40rem]"
        >
          {pipeline.map((stage, index) => {
            const review = latest.get(stage.key) ?? null;
            const state = stageNodeState(stage, review);
            const isSelected = stage.key === selected;
            const next = pipeline[index + 1];
            const workers = running.get(stage.key);
            return (
              <div key={stage.key} className="relative flex min-w-16 flex-1 justify-center">
                {next ? (
                  <span
                    aria-hidden="true"
                    data-slot="stage-connector"
                    data-filled={connectorFilled(stage) || undefined}
                    className={cn(
                      "absolute top-[calc(0.5rem+0.75rem-1px)] right-[calc(-50%+1rem)] left-[calc(50%+1rem)] h-0.5 rounded-full transition-colors duration-200",
                      connectorFilled(stage) ? "bg-status-green/70" : "bg-border",
                    )}
                  />
                ) : null}
                <button
                  ref={(element) => {
                    if (element) refs.current.set(stage.key, element);
                    else refs.current.delete(stage.key);
                  }}
                  type="button"
                  role="tab"
                  id={`stage-node-${stage.key}`}
                  aria-label={stageNodeLabel(stage, review)}
                  aria-selected={isSelected}
                  aria-controls={isSelected ? controls : undefined}
                  aria-current={stage.key === current ? "step" : undefined}
                  tabIndex={isSelected ? 0 : -1}
                  data-state={state}
                  data-review={review?.state}
                  data-selected={isSelected || undefined}
                  onClick={() => onSelect(stage.key)}
                  onKeyDown={(event) => move(event, index)}
                  className={cn(
                    "relative z-10 flex w-full max-w-28 flex-col items-center gap-1 rounded-lg px-1 pt-2 pb-1.5 text-small outline-none transition-colors duration-150",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    isSelected
                      ? "bg-secondary text-foreground ring-1 ring-border ring-inset"
                      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "rounded-full bg-card",
                      isSelected && "bg-secondary",
                      state === "review" && "ring-2 ring-status-amber/40",
                    )}
                  >
                    <NodeMark state={state} />
                  </span>
                  <span
                    className={cn(
                      "max-w-full truncate",
                      isSelected && "font-medium",
                      stage.key === current && !isSelected && "text-foreground",
                    )}
                  >
                    {PROGRESS_STEP_LABELS[stage.key]}
                  </span>
                  {workers ? (
                    <span
                      data-slot="stage-running"
                      className="max-w-full truncate text-2xs text-status-blue motion-safe:animate-in motion-safe:fade-in-0"
                    >
                      {`running: ${workers.join(", ")}`}
                    </span>
                  ) : null}
                </button>
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </nav>
  );
}
