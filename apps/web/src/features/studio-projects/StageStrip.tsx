import {
  latestStudioReviews,
  PROGRESS_STEP_LABELS,
  type ProgressStepStatus,
  type StudioRun,
  type StudioStage,
  type StudioStageReview,
} from "@loomcast/contracts";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { CheckIcon, EyeIcon, MinusIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { REVIEW_STATE_LABELS, STAGE_STATUS_LABELS } from "./format";
import { StagePopover } from "./StagePopover";

/** A stage's status mark: hollow, accent (pulsing only with motion), green check, red, dash. */
export function StageMark({ status }: { status: ProgressStepStatus }) {
  const base = "flex size-4 shrink-0 items-center justify-center rounded-full";
  if (status === "done") {
    return (
      <span aria-hidden="true" className={cn(base, "bg-status-green text-white")}>
        <CheckIcon className="size-3" strokeWidth={3} />
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span aria-hidden="true" className={cn(base, "bg-status-red text-white")}>
        <XIcon className="size-3" strokeWidth={3} />
      </span>
    );
  }
  if (status === "skipped") {
    return (
      <span aria-hidden="true" className={cn(base, "text-muted-foreground")}>
        <MinusIcon className="size-3.5" />
      </span>
    );
  }
  if (status === "active") {
    return (
      <span aria-hidden="true" className={cn(base, "relative")}>
        <span className="absolute inset-0.5 rounded-full bg-status-blue/40 motion-safe:animate-ping" />
        <span className="size-2.5 rounded-full bg-status-blue" />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={base}>
      <span className="size-2.5 rounded-full border-[1.5px] border-muted-foreground/60" />
    </span>
  );
}

/** A stage that waits for the owner's review: an amber eye, whatever its status. */
export function ReviewMark() {
  return (
    <span
      aria-hidden="true"
      className="flex size-4 shrink-0 items-center justify-center rounded-full bg-status-amber text-white"
    >
      <EyeIcon className="size-2.5" strokeWidth={3} />
    </span>
  );
}

export interface StageStripProps {
  pipeline: readonly StudioStage[];
  /** The project's current stage, scrolled into view on phones. */
  current: StudioStage["key"];
  runs: readonly StudioRun[];
  readOnly: boolean;
  projectId: string;
  /** The project's stage reviews; a stage whose newest one is open reads "Needs your review". */
  reviews?: readonly StudioStageReview[];
}

/**
 * The ten stages as one segmented strip. Each segment opens its popover: the status, the skill,
 * the note, its newest review and the runs filed under it. A stage waiting for the owner's review
 * wears an amber eye and ring. On phones the strip scrolls sideways with the current stage in
 * view.
 */
export function StageStrip({
  pipeline,
  current,
  runs,
  readOnly,
  projectId,
  reviews = [],
}: StageStripProps) {
  const latest = latestStudioReviews(reviews);
  const currentRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, []);

  return (
    <ScrollArea orientation="horizontal" className="max-w-full shrink-0">
      <ol aria-label="Stages" className="flex min-w-max gap-1 pb-1 sm:min-w-0">
        {pipeline.map((stage) => {
          const review = latest.get(stage.key) ?? null;
          const waiting = review?.state === "requested";
          const label = `${PROGRESS_STEP_LABELS[stage.key]}, ${STAGE_STATUS_LABELS[stage.status]}${
            waiting ? `, ${REVIEW_STATE_LABELS.requested.toLowerCase()}` : ""
          }`;
          return (
            <li
              key={stage.key}
              ref={stage.key === current ? currentRef : undefined}
              className="min-w-24 flex-1"
            >
              <StagePopover
                stage={stage}
                review={review}
                runs={runs.filter((run) => run.stage === stage.key)}
                readOnly={readOnly}
                projectId={projectId}
              >
                <button
                  type="button"
                  aria-label={label}
                  aria-current={stage.key === current ? "step" : undefined}
                  data-status={stage.status}
                  data-review={review?.state}
                  className={cn(
                    "flex h-10 w-full items-center gap-2 whitespace-nowrap rounded-lg bg-card px-2.5 text-control text-muted-foreground shadow-card outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                    stage.status === "done" && "text-text-2",
                    stage.key === current &&
                      "bg-status-blue/10 text-foreground ring-1 ring-status-blue/50",
                    waiting && "bg-status-amber/10 text-foreground ring-2 ring-status-amber/70",
                  )}
                >
                  {waiting ? <ReviewMark /> : <StageMark status={stage.status} />}
                  <span className="truncate">{PROGRESS_STEP_LABELS[stage.key]}</span>
                </button>
              </StagePopover>
            </li>
          );
        })}
      </ol>
    </ScrollArea>
  );
}
