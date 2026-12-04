import type { ContentItem, PostFormat } from "@loomcast/contracts";
import { StatusPill } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { CalendarIcon, TriangleAlertIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { RelativeTime } from "@/components/RelativeTime";
import { ItemLink } from "@/features/content-item/ItemLink";
import { FormatIcon } from "@/features/post-formats/FormatBadge";
import { Poster } from "@/features/review-queue/Poster";
import { useWorkspaceParam } from "@/features/workspace/current";
import { formatDateTime } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import { formatDuration, formatTargetDay, isOverdue } from "./format";
import { type LibrarySort, parseSort, SORT_LABELS } from "./search";

/** States after which a passed target date is no longer a problem. */
const DONE_STATES = new Set(["published", "archived"]);

/** Formats whose picture is shown whole rather than cropped to the 9:16 box. */
const CONTAINED_FORMATS = new Set<PostFormat>(["image", "carousel", "video"]);

/**
 * Two columns on phones, three from 30rem and five from 55rem of the grid's own width. Every page
 * size is a multiple of 5 and the default 15 a multiple of 3, so full pages end on a full row.
 */
const GRID_CLASS =
  "grid grid-cols-2 gap-3 @min-[30rem]/grid:grid-cols-3 @min-[30rem]/grid:gap-4 @min-[55rem]/grid:grid-cols-5";

const CARD_LINK = "a[data-card-link]";

export interface LibraryGridProps {
  items: ContentItem[];
  sort: LibrarySort;
  seriesName: (id: string) => string | undefined;
  /** A menu of quick actions for a card. */
  actions?: (item: ContentItem) => ReactNode;
}

/**
 * The library as poster cards, the table's page drawn as a grid. One card's title is in the tab
 * order at a time: Left and Right move one card, Up and Down one row, Home and End to the ends.
 */
export function LibraryGrid({ items, sort, seriesName, actions }: LibraryGridProps) {
  const now = useNow();
  const listRef = useRef<HTMLUListElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeId),
  );
  const { key, descending } = parseSort(sort);

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const links = Array.from(listRef.current?.querySelectorAll<HTMLAnchorElement>(CARD_LINK) ?? []);
    const index = links.indexOf(event.target as HTMLAnchorElement);
    if (index < 0) return;
    // Cards sharing the first card's top edge make one row.
    const top = links[0]?.closest("li")?.offsetTop;
    const columns = Math.max(
      1,
      links.filter((link) => link.closest("li")?.offsetTop === top).length,
    );
    const steps: Record<string, number> = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index - columns,
      ArrowDown: index + columns,
      Home: 0,
      End: links.length - 1,
    };
    const next = steps[event.key];
    if (next === undefined) return;
    event.preventDefault();
    links[Math.min(links.length - 1, Math.max(0, next))]?.focus();
  };

  return (
    <div className="@container/grid">
      <ul
        ref={listRef}
        aria-label={`Videos, sorted by ${SORT_LABELS[key].toLowerCase()}, ${descending ? "descending" : "ascending"}`}
        onKeyDown={onKeyDown}
        className={GRID_CLASS}
      >
        {items.map((item, index) => (
          <GridCard
            key={item.id}
            item={item}
            series={item.seriesId ? seriesName(item.seriesId) : undefined}
            now={now}
            tabbable={index === activeIndex}
            onFocus={() => setActiveId(item.id)}
            actions={actions?.(item)}
          />
        ))}
      </ul>
    </div>
  );
}

function GridCard({
  item,
  series,
  now,
  tabbable,
  onFocus,
  actions,
}: {
  item: ContentItem;
  series: string | undefined;
  now: number;
  tabbable: boolean;
  onFocus: () => void;
  actions: ReactNode;
}) {
  const workspaceParam = useWorkspaceParam();
  const overdue =
    item.targetAt !== null && !DONE_STATES.has(item.state) && isOverdue(item.targetAt, now);

  return (
    <li
      data-item-id={item.id}
      className={cn(
        "relative flex min-w-0 flex-col rounded-lg border bg-card shadow-card transition-colors hover:border-input",
        "has-[a[data-card-link]:focus-visible]:ring-2 has-[a[data-card-link]:focus-visible]:ring-ring",
        "data-[focused=true]:ring-2 data-[focused=true]:ring-primary",
      )}
    >
      <div className="relative">
        <Poster
          preview={item.preview}
          format={item.format}
          fit={CONTAINED_FORMATS.has(item.format) ? "contain" : "cover"}
          className="w-full rounded-none rounded-t-lg border-b ring-0"
          iconClassName="size-6"
        />
        {item.durationMs !== null ? (
          <span className="absolute right-1.5 bottom-1.5 rounded-sm bg-background/80 px-1 text-foreground text-xs tabular-nums">
            <span className="sr-only">Length </span>
            {formatDuration(item.durationMs)}
          </span>
        ) : null}
      </div>
      {/* The card (`li`) positions the title's stretched link, so the poster opens it too. */}
      <div className="flex flex-1 flex-col p-3">
        <div className="flex items-start gap-1">
          <ItemLink
            itemId={item.id}
            from={{ key: "videos" }}
            workspace={workspaceParam}
            data-card-link=""
            tabIndex={tabbable ? 0 : -1}
            onFocus={onFocus}
            className="line-clamp-2 min-h-[2lh] min-w-0 flex-1 font-medium text-foreground text-sm leading-snug outline-none after:absolute after:inset-0 after:rounded-lg after:content-['']"
          >
            {item.title}
          </ItemLink>
          {actions ? <div className="relative z-10 -mt-1 -mr-1.5 shrink-0">{actions}</div> : null}
        </div>
        <div className="mt-2 flex min-w-0 items-center gap-1.5">
          <StatusPill kind="pipeline" status={item.state} />
          {item.lastError ? (
            <span title={item.lastError.message} className="inline-flex shrink-0 text-status-red">
              <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
              <span className="sr-only">Last step failed: {item.lastError.message}</span>
            </span>
          ) : null}
          <span className="ml-auto text-muted-foreground text-xs tabular-nums">
            v{item.versionNo}
          </span>
        </div>
        <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
          <FormatIcon format={item.format} label />
          <span className="min-w-0 truncate">{series ?? "No series"}</span>
        </div>
        <div className="mt-auto flex items-center gap-2 pt-2.5 text-muted-foreground text-xs tabular-nums">
          {item.targetAt ? (
            <time
              dateTime={item.targetAt}
              title={formatDateTime(item.targetAt)}
              className={cn("inline-flex items-center gap-1", overdue && "text-status-red")}
            >
              <CalendarIcon aria-hidden="true" className="size-3" />
              <span className="sr-only">Target </span>
              {formatTargetDay(item.targetAt, now)}
              {overdue ? <span className="sr-only"> (passed)</span> : null}
            </time>
          ) : null}
          <span className="ml-auto shrink-0">
            <span className="sr-only">Updated </span>
            <RelativeTime value={item.updatedAt} />
          </span>
        </div>
      </div>
    </li>
  );
}

/** Placeholder cards in the grid's layout while the first page loads. */
export function LibraryGridSkeleton({ cards = 15 }: { cards?: number }) {
  return (
    <div aria-hidden="true" className="@container/grid">
      <div className={GRID_CLASS}>
        {Array.from({ length: Math.min(cards, 15) }, (_, index) => (
          <div key={index} className="flex flex-col rounded-lg border bg-card shadow-card">
            <div className="border-b">
              <Skeleton className="aspect-reel w-full rounded-none rounded-t-lg" />
            </div>
            {/* The card body's lines at their own heights: the two-line title, the status
                row, the format and series row, and the dates at the foot. */}
            <div className="flex flex-col p-3">
              <div className="flex h-[2lh] flex-col justify-around text-sm leading-snug">
                <Skeleton className="h-3 w-4/5" />
                <Skeleton className="h-3 w-2/5" />
              </div>
              <div className="mt-2 flex h-[1lh] items-center text-sm">
                <Skeleton className="h-3 w-16 rounded-full" />
              </div>
              <div className="mt-1.5 flex h-[1lh] items-center text-xs">
                <Skeleton className="h-2.5 w-24" />
              </div>
              <div className="pt-2.5 text-xs">
                <div className="flex h-[1lh] items-center">
                  <Skeleton className="h-2.5 w-12" />
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
