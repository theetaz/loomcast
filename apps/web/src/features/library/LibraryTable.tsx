import type { ContentItem } from "@loomcast/contracts";
import { StatusPill } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useNavigate } from "@tanstack/react-router";
import { ArrowDownIcon, ArrowUpIcon, TriangleAlertIcon } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, type ReactNode, useRef, useState } from "react";
import { RelativeTime } from "@/components/RelativeTime";
import { archiveWords } from "@/features/asset-archive/ArchiveMark";
import { ItemLink, useItemLinkOptions } from "@/features/content-item/ItemLink";
import { FormatBadge, FormatIcon } from "@/features/post-formats/FormatBadge";
import { Poster } from "@/features/review-queue/Poster";
import { useWorkspaceParam } from "@/features/workspace/current";
import { formatDateTime } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import { formatDuration, formatTargetDay, isOverdue } from "./format";
import { type LibrarySort, type LibrarySortKey, parseSort, SORT_LABELS } from "./search";

const COLUMNS: { key: LibrarySortKey; label: string; className: string }[] = [
  { key: "title", label: SORT_LABELS.title, className: "" },
  { key: "series", label: SORT_LABELS.series, className: "hidden w-40 lg:table-cell" },
  { key: "state", label: SORT_LABELS.state, className: "w-26 sm:w-32" },
  { key: "version", label: SORT_LABELS.version, className: "hidden w-18 md:table-cell" },
  { key: "target", label: SORT_LABELS.target, className: "hidden w-24 sm:table-cell" },
  { key: "duration", label: SORT_LABELS.duration, className: "hidden w-18 md:table-cell" },
  { key: "updated", label: SORT_LABELS.updated, className: "w-16 sm:w-24" },
];

/** States after which a passed target date is no longer a problem. */
const DONE_STATES = new Set(["published", "archived"]);

export interface LibraryTableProps {
  items: ContentItem[];
  sort: LibrarySort;
  onSortChange: (key: LibrarySortKey) => void;
  seriesName: (id: string) => string | undefined;
  /** A menu of quick actions for a row. */
  actions?: (item: ContentItem) => ReactNode;
}

/**
 * The library as a dense table. Column headers sort the loaded items. The title of one row is in
 * the tab order at a time: arrow keys, Home and End move between rows and Enter opens one.
 */
export function LibraryTable({
  items,
  sort,
  onSortChange,
  seriesName,
  actions,
}: LibraryTableProps) {
  const workspaceParam = useWorkspaceParam();
  const navigate = useNavigate();
  const itemLink = useItemLinkOptions();
  const now = useNow();
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const { key: sortKey, descending } = parseSort(sort);
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeId),
  );

  const rowLinks = () =>
    Array.from(bodyRef.current?.querySelectorAll<HTMLAnchorElement>("a[data-row-link]") ?? []);

  const onKeyDown = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const links = rowLinks();
    const index = links.indexOf(event.target as HTMLAnchorElement);
    if (index < 0) return;
    let next: number | null = null;
    if (event.key === "ArrowDown") next = Math.min(links.length - 1, index + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, index - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = links.length - 1;
    if (next === null) return;
    event.preventDefault();
    links[next]?.focus();
  };

  const onRowClick = (event: MouseEvent<HTMLTableRowElement>, item: ContentItem) => {
    // Links, buttons and menus inside the row handle their own clicks.
    if ((event.target as HTMLElement).closest("a, button, [role=menu], [role=menuitem]")) return;
    if (window.getSelection()?.toString()) return;
    void navigate(itemLink(item.id, { key: "videos" }, undefined, { workspace: workspaceParam }));
  };

  const sortHeader = (column: (typeof COLUMNS)[number]) => {
    const active = column.key === sortKey;
    const Arrow = descending ? ArrowDownIcon : ArrowUpIcon;
    return (
      <th
        key={column.key}
        scope="col"
        aria-sort={active ? (descending ? "descending" : "ascending") : undefined}
        className={cn("px-2 font-medium first:pl-5", column.className)}
      >
        <button
          type="button"
          onClick={() => onSortChange(column.key)}
          className={cn(
            "-mx-1 inline-flex h-6 max-w-full items-center gap-1 rounded-sm px-1 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
            active && "text-foreground",
          )}
        >
          <span className="truncate">{column.label}</span>
          {active ? <Arrow aria-hidden="true" className="size-3 shrink-0" /> : null}
        </button>
      </th>
    );
  };

  return (
    <table className="w-full table-fixed border-collapse text-left">
      <caption className="sr-only">
        Videos, sorted by {COLUMNS.find((column) => column.key === sortKey)?.label.toLowerCase()}
      </caption>
      <thead>
        <tr className="h-11 border-b text-muted-foreground text-xs">
          {COLUMNS.slice(0, 1).map(sortHeader)}
          <th scope="col" className="hidden w-28 px-2 font-medium md:table-cell">
            Type
          </th>
          {COLUMNS.slice(1).map(sortHeader)}
          <th scope="col" className="w-10 pr-3">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody ref={bodyRef} onKeyDown={onKeyDown}>
        {items.map((item, index) => {
          const series = item.seriesId ? seriesName(item.seriesId) : undefined;
          const overdue =
            item.targetAt !== null && !DONE_STATES.has(item.state) && isOverdue(item.targetAt, now);
          return (
            <tr
              key={item.id}
              data-item-id={item.id}
              onClick={(event) => onRowClick(event, item)}
              className={cn(
                "h-(--row-h) cursor-pointer border-divider border-t text-sm transition-colors first:border-t-0",
                "hover:bg-muted/50 has-[a[data-row-link]:focus-visible]:bg-muted/50",
                // Pointed out after a request for changes (`useFocusItem`).
                "data-[focused=true]:bg-primary/8 data-[focused=true]:outline-2 data-[focused=true]:outline-primary data-[focused=true]:-outline-offset-2",
                "has-[a[data-row-link]:focus-visible]:ring-2 has-[a[data-row-link]:focus-visible]:ring-ring has-[a[data-row-link]:focus-visible]:ring-inset",
              )}
            >
              <td className="py-0 pr-2 pl-5">
                <div className="flex min-w-0 items-center gap-3">
                  <Poster
                    preview={item.preview}
                    format={item.format}
                    className="hidden w-6 sm:flex"
                    compactMark
                  />
                  {/* The Type column names the format from md up. */}
                  <FormatIcon format={item.format} label className="sr-only md:hidden" />
                  <ItemLink
                    itemId={item.id}
                    from={{ key: "videos" }}
                    workspace={workspaceParam}
                    data-row-link=""
                    tabIndex={index === activeIndex ? 0 : -1}
                    onFocus={() => setActiveId(item.id)}
                    className="min-w-0 truncate font-medium text-foreground outline-none"
                  >
                    {item.title}
                    {item.preview?.archive ? (
                      <span className="sr-only"> {archiveWords(item.preview.archive)}</span>
                    ) : null}
                  </ItemLink>
                  {item.lastError ? (
                    <span
                      title={item.lastError.message}
                      className="inline-flex shrink-0 text-status-red"
                    >
                      <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
                      <span className="sr-only">Last step failed: {item.lastError.message}</span>
                    </span>
                  ) : null}
                </div>
              </td>
              <td className="hidden px-2 md:table-cell">
                <FormatBadge format={item.format} />
              </td>
              <td className="hidden truncate px-2 text-text-2 lg:table-cell">
                {series ?? <span className="text-muted-foreground">—</span>}
              </td>
              <td className="px-2">
                <StatusPill kind="pipeline" status={item.state} />
              </td>
              <td className="hidden px-2 text-muted-foreground tabular-nums md:table-cell">
                v{item.versionNo}
              </td>
              <td
                className={cn(
                  "hidden px-2 tabular-nums sm:table-cell",
                  overdue ? "text-status-red" : "text-text-2",
                )}
              >
                {item.targetAt ? (
                  <time dateTime={item.targetAt} title={formatDateTime(item.targetAt)}>
                    {formatTargetDay(item.targetAt, now)}
                    {overdue ? <span className="sr-only"> (passed)</span> : null}
                  </time>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              <td className="hidden px-2 text-muted-foreground tabular-nums md:table-cell">
                {item.durationMs !== null ? formatDuration(item.durationMs) : "—"}
              </td>
              <td className="px-2">
                <RelativeTime
                  value={item.updatedAt}
                  className="text-muted-foreground text-xs tabular-nums"
                />
              </td>
              <td className="pr-3 text-right">{actions?.(item)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const SKELETON_WIDTHS = ["w-3/5", "w-2/5", "w-2/3", "w-1/3", "w-1/2", "w-5/12"];

/**
 * Placeholder for one page of the table: its header, then `rows` rows of the real row's height,
 * each under the same hairline, so the table takes exactly their place.
 */
export function LibraryTableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-hidden="true">
      <div className="h-11 border-b" />
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="border-divider border-t first:border-t-0">
          <div className="flex h-(--row-h) items-center gap-3 px-5">
            <Skeleton className="hidden aspect-reel w-6 rounded-sm sm:block" />
            <div className="flex-1">
              <Skeleton className={cn("h-3", SKELETON_WIDTHS[index % SKELETON_WIDTHS.length])} />
            </div>
            <Skeleton className="hidden h-4 w-14 rounded-full md:block" />
            <Skeleton className="hidden h-2.5 w-24 lg:block" />
            <Skeleton className="h-4 w-16 rounded-full" />
            <Skeleton className="hidden h-2.5 w-12 sm:block" />
            <Skeleton className="h-2.5 w-8" />
          </div>
        </div>
      ))}
    </div>
  );
}
