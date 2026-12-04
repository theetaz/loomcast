import type { ContentCounts, ContentItem, PipelineState } from "@loomcast/contracts";
import { statusStyle } from "@loomcast/ui/components/StatusPill";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ItemLink } from "@/features/content-item/ItemLink";
import { FormatIcon } from "@/features/post-formats/FormatBadge";
import { Poster } from "@/features/review-queue/Poster";
import { useWorkspaceParam } from "@/features/workspace/current";
import { formatDateTime } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import { formatDuration, formatTargetDay, isOverdue } from "./format";
import { groupByState } from "./items";

export interface PipelineBoardProps {
  items: ContentItem[];
  /** The filtered states; every state but archived when empty. */
  states: PipelineState[];
  seriesName: (id: string) => string | undefined;
  actions?: (item: ContentItem) => ReactNode;
  /**
   * Every item per state from the server, so a column counts what it holds, not only what is
   * loaded. Without it the loaded cards are counted.
   */
  counts?: ContentCounts["byState"] | undefined;
}

/**
 * The pipeline as columns, one per state. It is read-only: items move between columns through
 * production and review, never by dragging. Columns scroll sideways on narrow screens.
 */
export function PipelineBoard({ items, states, seriesName, actions, counts }: PipelineBoardProps) {
  const now = useNow();
  const columns = groupByState(items, states);

  return (
    // Every card is a link, and a focused card scrolls into view, so the keyboard reaches all columns.
    <ScrollArea
      role="region"
      aria-label="Pipeline board"
      orientation="horizontal"
      viewportClassName="snap-x snap-mandatory sm:snap-none"
    >
      <ol className="flex w-max items-start gap-3 pb-3">
        {columns.map((column) => {
          const count = Math.max(counts?.[column.state] ?? 0, column.items.length);
          return (
            <li
              key={column.state}
              aria-label={`${statusStyle("pipeline", column.state).label}, ${count} ${count === 1 ? "item" : "items"}`}
              data-state={column.state}
              className={cn(
                "flex shrink-0 snap-start flex-col gap-1.5 rounded-xl border bg-muted/50 p-1.5",
                // Empty columns stay narrow, so the ones with work in them get the room.
                column.items.length > 0 ? "w-[min(80vw,--spacing(66))]" : "w-44",
              )}
            >
              <h3 className="flex items-baseline gap-2 px-2.5 pt-2 pb-1.5 font-semibold text-sm">
                {statusStyle("pipeline", column.state).label}
                <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
              </h3>
              {column.items.length > 0 ? (
                <ul className="flex flex-col gap-1.5">
                  {column.items.map((item) => (
                    <BoardCard
                      key={item.id}
                      item={item}
                      series={item.seriesId ? seriesName(item.seriesId) : undefined}
                      now={now}
                      actions={actions?.(item)}
                    />
                  ))}
                </ul>
              ) : (
                <p className="flex h-14 items-center justify-center rounded-lg border border-dashed text-muted-foreground text-xs">
                  Nothing here
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </ScrollArea>
  );
}

function BoardCard({
  item,
  series,
  now,
  actions,
}: {
  item: ContentItem;
  series: string | undefined;
  now: number;
  actions: ReactNode;
}) {
  const workspaceParam = useWorkspaceParam();
  const overdue =
    item.targetAt !== null &&
    item.state !== "published" &&
    item.state !== "archived" &&
    isOverdue(item.targetAt, now);

  return (
    <li
      data-item-id={item.id}
      className={cn(
        "relative flex gap-2.5 rounded-lg border bg-card p-2.5 shadow-card transition-colors hover:border-input",
        "has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring",
        "data-[focused=true]:ring-2 data-[focused=true]:ring-primary",
      )}
    >
      {item.preview ? (
        <Poster preview={item.preview} format={item.format} className="w-11 self-start" />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <ItemLink
          itemId={item.id}
          from={{ key: "videos" }}
          workspace={workspaceParam}
          className="line-clamp-3 pr-6 font-medium text-foreground text-sm leading-snug outline-none after:absolute after:inset-0 after:rounded-lg after:content-['']"
        >
          {item.title}
        </ItemLink>
        <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
          {item.lastError ? (
            <span title={item.lastError.message} className="inline-flex shrink-0 text-status-red">
              <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
              <span className="sr-only">Last step failed: {item.lastError.message}</span>
            </span>
          ) : null}
          <FormatIcon format={item.format} label />
          <span className="min-w-0 truncate">{series ?? "No series"}</span>
        </div>
        <div className="mt-auto flex items-center gap-2 pt-2 text-muted-foreground text-xs">
          {item.targetAt ? (
            <time
              dateTime={item.targetAt}
              title={formatDateTime(item.targetAt)}
              className={cn("tabular-nums", overdue && "text-status-red")}
            >
              {formatTargetDay(item.targetAt, now)}
              {overdue ? <span className="sr-only"> (passed)</span> : null}
            </time>
          ) : null}
          <span className="ml-auto shrink-0 tabular-nums">
            {item.durationMs !== null ? `${formatDuration(item.durationMs)} · ` : ""}v
            {item.versionNo}
          </span>
        </div>
      </div>
      {actions ? <div className="absolute top-1.5 right-1.5 z-10">{actions}</div> : null}
    </li>
  );
}
