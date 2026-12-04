import {
  PROGRESS_STEP_LABELS,
  type ProgressStepStatus,
  type StudioRun,
  type StudioStage,
} from "@loomcast/contracts";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { CheckIcon, MinusIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { STAGE_STATUS_LABELS } from "./format";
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

export interface StageStripProps {
  pipeline: readonly StudioStage[];
  /** The project's current stage, scrolled into view on phones. */
  current: StudioStage["key"];
  runs: readonly StudioRun[];
  readOnly: boolean;
  projectId: string;
}

/**
 * The ten stages as one segmented strip. Each segment opens its popover: the status, the skill,
 * the note and the runs filed under it. On phones the strip scrolls sideways with the current
 * stage in view.
 */
export function StageStrip({ pipeline, current, runs, readOnly, projectId }: StageStripProps) {
  const currentRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, []);

  return (
    <ScrollArea orientation="horizontal" className="max-w-full shrink-0">
      <ol aria-label="Stages" className="flex min-w-max gap-1 pb-1 sm:min-w-0">
        {pipeline.map((stage) => (
          <li
            key={stage.key}
            ref={stage.key === current ? currentRef : undefined}
            className="min-w-24 flex-1"
          >
            <StagePopover
              stage={stage}
              runs={runs.filter((run) => run.stage === stage.key)}
              readOnly={readOnly}
              projectId={projectId}
            >
              <button
                type="button"
                aria-label={`${PROGRESS_STEP_LABELS[stage.key]}, ${STAGE_STATUS_LABELS[stage.status]}`}
                aria-current={stage.key === current ? "step" : undefined}
                data-status={stage.status}
                className={cn(
                  "flex h-10 w-full items-center gap-2 whitespace-nowrap rounded-lg bg-card px-2.5 text-control text-muted-foreground shadow-card outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  stage.status === "done" && "text-text-2",
                  stage.key === current &&
                    "bg-status-blue/10 text-foreground ring-1 ring-status-blue/50",
                )}
              >
                <StageMark status={stage.status} />
                <span className="truncate">{PROGRESS_STEP_LABELS[stage.key]}</span>
              </button>
            </StagePopover>
          </li>
        ))}
      </ol>
    </ScrollArea>
  );
}
