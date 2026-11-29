import type { SeriesStatus } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";

const STYLES: Record<SeriesStatus, { label: string; className: string; tone: string }> = {
  active: { label: "Active", className: "before:bg-status-green", tone: "green" },
  paused: { label: "Paused", className: "before:bg-status-amber", tone: "amber" },
  archived: { label: "Archived", className: "before:bg-status-gray", tone: "gray" },
};

/** A series' status in the status-pill style (a tone dot beside the label): green active, amber paused, gray archived. */
export function SeriesStatusBadge({
  status,
  className,
}: {
  status: SeriesStatus;
  className?: string;
}) {
  const style = STYLES[status];
  return (
    <span
      data-status={status}
      data-tone={style.tone}
      className={cn(
        "inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm text-text-2",
        "before:size-1.5 before:shrink-0 before:rounded-full before:content-['']",
        style.className,
        className,
      )}
    >
      {style.label}
    </span>
  );
}
