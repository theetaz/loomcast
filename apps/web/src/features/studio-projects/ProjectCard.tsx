import {
  PROGRESS_STEP_LABELS,
  type StudioProject,
  type StudioRunSummary,
  type StudioStage,
} from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { LoaderCircleIcon } from "lucide-react";
import type { ReactNode } from "react";
import { RelativeTime } from "@/components/RelativeTime";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { Poster } from "@/features/review-queue/Poster";
import { countsLine, runPercent, STAGE_ICONS, STAGE_STATUS_LABELS, toolCommand } from "./format";

/** One segment per stage, coloured by status: the compact pipeline of a card or a table row. */
export function StageDots({
  pipeline,
  className,
}: {
  pipeline: readonly StudioStage[];
  className?: string;
}) {
  return (
    <ol aria-label="Stages" className={cn("flex min-w-0 flex-1 items-center gap-0.5", className)}>
      {pipeline.map((stage) => (
        <li
          key={stage.key}
          title={`${PROGRESS_STEP_LABELS[stage.key]}: ${STAGE_STATUS_LABELS[stage.status]}`}
          data-status={stage.status}
          className={cn(
            "h-1.5 flex-1 rounded-full",
            stage.status === "done" && "bg-status-green",
            stage.status === "active" && "bg-status-blue",
            stage.status === "failed" && "bg-status-red",
            stage.status === "skipped" && "bg-border",
            stage.status === "pending" && "bg-secondary",
          )}
        >
          <span className="sr-only">
            {PROGRESS_STEP_LABELS[stage.key]}: {STAGE_STATUS_LABELS[stage.status]}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** "cm analyze · 62%" with a spinner, or the phase when the tool gives no fraction. */
export function RunChip({ run, className }: { run: StudioRunSummary; className?: string }) {
  const percent = runPercent(run.progress);
  const detail =
    run.status === "queued" ? "waiting" : percent !== null ? `${percent}%` : run.progress?.phase;
  const label = `${toolCommand(run.tool)}${detail ? ` · ${detail}` : ""}`;
  return (
    <span
      data-slot="run-chip"
      className={cn(
        "inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-md bg-status-blue/10 px-2 font-mono text-2xs text-text-2 tabular-nums",
        className,
      )}
    >
      <LoaderCircleIcon
        aria-hidden="true"
        className="size-3 shrink-0 text-status-blue motion-safe:animate-spin"
      />
      <span className="sr-only">Running </span>
      <span className="truncate">{label}</span>
    </span>
  );
}

/** The primary item's picture, else a tile with the current stage's icon. 16:9 either way. */
export function ProjectCover({
  project,
  className,
}: {
  project: StudioProject;
  className?: string;
}) {
  if (project.cover) {
    return (
      <Poster
        preview={project.cover}
        {...(project.format ? { format: project.format } : {})}
        className={cn("aspect-video w-full rounded-none ring-0", className)}
      />
    );
  }
  const Icon = STAGE_ICONS[project.stage];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex aspect-video w-full items-center justify-center bg-muted text-muted-foreground",
        className,
      )}
    >
      <Icon className="size-6" />
    </span>
  );
}

/**
 * A project as a card. Every card is the same height: the cover is a 16:9 box, the title one
 * line, and the running-tool chip has its row whether or not a tool runs.
 */
export function ProjectCard({ project, title }: { project: StudioProject; title?: ReactNode }) {
  return (
    <article
      aria-label={project.title}
      className="flex h-full flex-col overflow-hidden rounded-xl bg-card text-card-foreground shadow-card"
    >
      <ProjectCover project={project} />
      <div className="flex flex-1 flex-col gap-2 p-(--card-pad)">
        <h3 className="truncate text-heading text-foreground">{title ?? project.title}</h3>
        <div className="flex items-center gap-2">
          <StageDots pipeline={project.pipeline} />
          <span className="shrink-0 text-small text-text-2">
            {PROGRESS_STEP_LABELS[project.stage]}
          </span>
        </div>
        <div className="flex h-6 items-center">
          {project.activeRun ? <RunChip run={project.activeRun} /> : null}
        </div>
        <p className="truncate text-small text-muted-foreground tabular-nums">
          {countsLine(project.counts, project.itemIds.length)}
        </p>
        <p className="mt-auto flex items-center gap-1.5 text-small text-muted-foreground">
          {project.format ? (
            <>
              <span>{formatLabel(project.format)}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          <span>
            updated <RelativeTime value={project.updatedAt} format="relative" />
          </span>
        </p>
      </div>
    </article>
  );
}

/** A card's placeholder, the same size as a loaded card. */
export function ProjectCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex h-full flex-col overflow-hidden rounded-xl bg-card shadow-card"
    >
      <Skeleton className="aspect-video w-full rounded-none" />
      <div className="flex flex-1 flex-col gap-2 p-(--card-pad)">
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-4 w-full" />
        <div className="h-6" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
      </div>
    </div>
  );
}

/** The card grid: as many 18rem columns as fit, every card in a row the same height. */
export const PROJECT_GRID_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-4";
