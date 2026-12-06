import type {
  ProgressHealth,
  ProgressStepKey,
  ProgressStepStatus,
  StudioProjectCounts,
  StudioReviewState,
  StudioRunProgress,
} from "@loomcast/contracts";
import {
  CalendarClockIcon,
  CircleCheckBigIcon,
  FileTextIcon,
  FilmIcon,
  ImageIcon,
  LightbulbIcon,
  ListChecksIcon,
  type LucideIcon,
  MicIcon,
  SearchIcon,
  SendIcon,
} from "lucide-react";

/** Each stage's icon, for a project without a cover and the stage strip. */
export const STAGE_ICONS: Record<ProgressStepKey, LucideIcon> = {
  idea: LightbulbIcon,
  research: SearchIcon,
  script: FileTextIcon,
  voice: MicIcon,
  visuals: ImageIcon,
  render: FilmIcon,
  checks: ListChecksIcon,
  ready: CircleCheckBigIcon,
  scheduled: CalendarClockIcon,
  published: SendIcon,
};

/** A stage review's state, as the strip, the popover and the review card say it. */
export const REVIEW_STATE_LABELS: Record<StudioReviewState, string> = {
  requested: "Needs your review",
  approved: "Approved",
  changes_requested: "Changes requested",
};

/** Says where a reported stage's status comes from; its status control is locked. */
export const REPORTED_BY = "Reported by content-machine";

export const STAGE_STATUS_LABELS: Record<ProgressStepStatus, string> = {
  pending: "Pending",
  active: "Active",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

export const HEALTH_LABELS: Record<ProgressHealth, string> = {
  idle: "Waiting",
  active: "In progress",
  failed: "Failed",
  done: "Done",
};

/** A tool id as people type it: `cm.analyze` reads `cm analyze`. */
export function toolCommand(tool: string): string {
  return tool.replaceAll(".", " ");
}

const countFormat = new Intl.NumberFormat();

/** "1 source", "3 sources". */
export function plural(count: number, one: string, many: string): string {
  return `${countFormat.format(count)} ${count === 1 ? one : many}`;
}

/** "3 sources · 5 runs · 2 outputs", leaving out what is zero except sources. */
export function countsLine(counts: StudioProjectCounts, outputs: number): string {
  return [
    plural(counts.sources, "source", "sources"),
    counts.runs > 0 ? plural(counts.runs, "run", "runs") : null,
    outputs > 0 ? plural(outputs, "output", "outputs") : null,
    counts.notes > 0 ? plural(counts.notes, "note", "notes") : null,
    counts.openComments > 0 ? plural(counts.openComments, "comment", "comments") : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

/** How far a run is, as a whole percentage, when the tool knows. */
export function runPercent(progress: StudioRunProgress | null): number | null {
  if (progress?.fraction === undefined) return null;
  return Math.round(progress.fraction * 100);
}

/** The tool's own words for its step, with "2/5" when it counts: "transcribe 2/5". */
export function runPhase(progress: StudioRunProgress | null): string | null {
  if (!progress) return null;
  const counted =
    progress.done !== undefined && progress.total !== undefined
      ? ` ${progress.done}/${progress.total}`
      : "";
  return `${progress.phase}${counted}`;
}

/** A length in milliseconds as `1:11` or `1:02:03`. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** A duration in milliseconds as `9s`, `1m 12s` or `1h 4m`. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ${total % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** A file size as `2.1 MB`. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
