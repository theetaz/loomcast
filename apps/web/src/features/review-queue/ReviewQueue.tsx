import type { ContentItem } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Kbd } from "@loomcast/ui/components/kbd";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { ClipboardCheckIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { StaleListPill } from "@/components/StaleListPill";
import { TablePagination } from "@/components/TablePagination";
import { formatDuration } from "@/features/library/format";
import { useSeriesOptions } from "@/features/library/queries";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { useWorkspaceParam } from "@/features/workspace/current";
import { formatDateTime } from "@/lib/format";
import { type PageSearch, pageOf, usePagedQuery } from "@/lib/page-search";
import { clearListStale } from "@/lib/stale-lists";
import { useNow } from "@/lib/use-now";
import { type DeadlineTone, deadlineOf } from "./deadline";
import { Poster } from "./Poster";
import { reviewQueueListKey, reviewQueuePageQueryOptions, useReviewQueueLive } from "./queries";
import { useQueueKeys } from "./use-queue-keys";

const ROW_LINK = "a[data-queue-link]";

/** Only a passed or near date takes a colour; the rest stays quiet. */
const TONES: Record<DeadlineTone, string> = {
  red: "text-destructive",
  amber: "text-warning",
  blue: "text-text-2",
  gray: "text-muted-foreground",
};

const NOUN = ["video", "videos"] as const;
const countFormat = new Intl.NumberFormat();

/**
 * The workspace's videos waiting for a decision, the nearest publishing date first, in numbered
 * pages whose page and size live in the address. `j` and `k` move between them and Enter opens
 * one; the item page holds the review actions. A decision taken elsewhere shows on its row, and
 * the queue offers a refresh instead of moving rows.
 */
export function ReviewQueue({ workspaceId, search }: { workspaceId: string; search: PageSearch }) {
  useReviewQueueLive();
  const workspaceParam = useWorkspaceParam();
  const now = useNow();
  const { page, pageSize } = pageOf(search);
  const query = usePagedQuery(
    (target) => reviewQueuePageQueryOptions(workspaceId, target, pageSize),
    page,
  );
  const { byId: seriesById } = useSeriesOptions(workspaceId);
  const listRef = useRef<HTMLOListElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const listKey = reviewQueueListKey(workspaceId);

  const items = query.data?.items ?? [];
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeId),
  );
  useQueueKeys(listRef, ROW_LINK, activeIndex);

  const readAt = query.isPlaceholderData ? 0 : query.dataUpdatedAt;
  useEffect(() => {
    if (readAt > 0) clearListStale(listKey);
  }, [readAt, listKey]);

  const total = query.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  // With one page every overdue item is on screen; with more, they lead page 1 anyway.
  const overdue =
    pageCount === 1
      ? items.filter((item) => item.targetAt && Date.parse(item.targetAt) <= now).length
      : 0;
  const pending = query.isPlaceholderData;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {query.data ? (
          <p className="text-muted-foreground text-sm tabular-nums" aria-live="polite">
            {`${countFormat.format(total)} ${total === 1 ? NOUN[0] : NOUN[1]}`}
            {overdue > 0 ? (
              <span className="text-destructive"> · {overdue} past their date</span>
            ) : null}
          </p>
        ) : null}
        <StaleListPill
          listKey={listKey}
          onRefresh={() => void query.refetch()}
          refreshing={query.isRefetching}
        />
        <p className="ml-auto hidden items-center gap-1 text-muted-foreground text-xs md:flex">
          <Kbd>j</Kbd>
          <Kbd>k</Kbd> to move, <Kbd>Enter</Kbd> to open
        </p>
      </div>

      <section
        aria-label="Review queue"
        aria-busy={query.isPending || pending || undefined}
        className="overflow-hidden rounded-xl bg-card shadow-card"
      >
        {query.isPending ? (
          <QueueSkeleton />
        ) : query.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load the review queue"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : items.length === 0 ? (
          <EmptyState
            size="compact"
            icon={ClipboardCheckIcon}
            title="Nothing to review"
            description="Videos land here when they finish rendering and wait for your decision."
            action={
              <Button asChild variant="outline">
                <Link to="/w/$workspace/library" params={{ workspace: workspaceParam }}>
                  Open the library
                </Link>
              </Button>
            }
          />
        ) : (
          <ol
            ref={listRef}
            aria-label="Videos in review"
            className={cn(
              "transition-opacity duration-150 motion-reduce:transition-none",
              pending && "pointer-events-none opacity-60",
            )}
          >
            {items.map((item, index) => (
              <QueueRow
                key={item.id}
                item={item}
                seriesName={item.seriesId ? (seriesById.get(item.seriesId)?.name ?? null) : null}
                tabbable={index === activeIndex}
                onFocus={() => setActiveId(item.id)}
                now={now}
              />
            ))}
          </ol>
        )}
        {query.data && items.length > 0 ? (
          <TablePagination
            page={page}
            pageSize={pageSize}
            total={total}
            pageCount={pageCount}
            noun={NOUN}
            pending={pending}
          />
        ) : null}
      </section>
    </div>
  );
}

function QueueRow({
  item,
  seriesName,
  tabbable,
  onFocus,
  now,
}: {
  item: ContentItem;
  seriesName: string | null;
  tabbable: boolean;
  onFocus: () => void;
  now: number;
}) {
  const workspaceParam = useWorkspaceParam();
  const deadline = deadlineOf(item.targetAt, now);
  const context = seriesName ?? "";
  return (
    <li className="border-divider border-t first:border-t-0" data-item-id={item.id}>
      <Link
        to="/w/$workspace/content/$itemId"
        params={{ workspace: workspaceParam, itemId: item.id }}
        data-queue-link=""
        tabIndex={tabbable ? 0 : -1}
        onFocus={onFocus}
        className={cn(
          "flex items-center gap-4 px-(--card-pad) py-3 outline-none transition-colors",
          "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        )}
      >
        <Poster preview={item.preview} format={item.format} className="w-10" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium text-base text-foreground">{item.title}</span>
            {item.lastError ? (
              <span
                title={item.lastError.message}
                className="inline-flex shrink-0 text-destructive"
              >
                <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
                <span className="sr-only">Last step failed: {item.lastError.message}</span>
              </span>
            ) : null}
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground text-sm">
            {context ? <span className="min-w-0 truncate">{context}</span> : null}
            {context ? <span aria-hidden="true">·</span> : null}
            <span data-format={item.format}>{formatLabel(item.format)}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">v{item.versionNo}</span>
            {item.durationMs !== null ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{formatDuration(item.durationMs)}</span>
              </>
            ) : null}
            <span aria-hidden="true" className="hidden sm:inline">
              ·
            </span>
            <span className="hidden sm:inline">
              In review <RelativeTime value={item.updatedAt} format="relative" />
            </span>
          </span>
        </span>
        <span
          data-tone={deadline.tone}
          title={item.targetAt ? formatDateTime(item.targetAt) : undefined}
          className={cn(
            "inline-flex shrink-0 items-center whitespace-nowrap text-sm tabular-nums",
            TONES[deadline.tone],
          )}
        >
          <span aria-hidden="true">{deadline.label}</span>
          <span className="sr-only">{deadline.description}</span>
        </span>
      </Link>
    </li>
  );
}

function QueueSkeleton() {
  return (
    <div aria-hidden="true">
      {["w-1/2", "w-2/5", "w-3/5"].map((width) => (
        <div
          key={width}
          className="flex items-center gap-4 border-divider border-t px-(--card-pad) py-3 first:border-t-0"
        >
          <Skeleton className="aspect-reel w-10 rounded-sm" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className={cn("h-3.5", width)} />
            <Skeleton className="h-3 w-40" />
          </div>
          <Skeleton className="h-3.5 w-16" />
        </div>
      ))}
    </div>
  );
}
