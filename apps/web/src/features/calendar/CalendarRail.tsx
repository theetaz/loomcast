import type { CalendarResponse, PostStatus } from "@loomcast/contracts";
import { StatusDot, statusStyle } from "@loomcast/ui/components/StatusPill";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useInfiniteQuery } from "@tanstack/react-query";
import { GlobeIcon } from "lucide-react";
import { useMemo } from "react";
import { ItemLink } from "@/features/content-item/ItemLink";
import { formatDuration } from "@/features/library/format";
import { contentListQueryOptions } from "@/features/library/queries";
import type { LibraryFilter } from "@/features/library/search";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { Poster } from "@/features/review-queue/Poster";
import { isPublishedDryRun, isVisiblePost } from "./model";

/** The order the period's summary lists post states in. */
const SUMMARY_ORDER: readonly PostStatus[] = [
  "published",
  "queued",
  "publishing",
  "planned",
  "failed",
  "missed",
];

export interface PeriodSummaryRow {
  key: string;
  label: string;
  count: number;
  status?: PostStatus;
}

/**
 * How many posts of the period are in each state (states with none are left out), then the open
 * slots still to fill.
 */
export function periodSummary(
  data: CalendarResponse | undefined,
  earliestMs: number,
): PeriodSummaryRow[] {
  if (!data) return [];
  const counts = new Map<PostStatus, number>();
  let dryRuns = 0;
  for (const post of data.posts) {
    if (!isVisiblePost(post)) continue;
    if (isPublishedDryRun(post)) {
      dryRuns += 1;
      continue;
    }
    counts.set(post.status, (counts.get(post.status) ?? 0) + 1);
  }
  const rows: PeriodSummaryRow[] = SUMMARY_ORDER.filter((status) => counts.has(status)).map(
    (status) => ({
      key: status,
      status,
      label: statusStyle("post", status).label,
      count: counts.get(status) ?? 0,
    }),
  );
  if (dryRuns) rows.push({ key: "dry-run", label: "Dry runs", count: dryRuns });
  const open = data.slots.filter((slot) => !slot.postId && Date.parse(slot.at) >= earliestMs);
  if (open.length > 0) rows.push({ key: "open", label: "Open slots", count: open.length });
  return rows;
}

/** What the period holds, in a few figures, and the clock the board follows. */
export function PeriodSummary({
  title,
  data,
  pending = false,
  earliestMs,
  zone,
}: {
  title: string;
  data: CalendarResponse | undefined;
  /**
   * `data` is the previous period's while the next one loads: its figures stay, dimmed, instead
   * of a shorter skeleton that would move the cards under this one twice.
   */
  pending?: boolean;
  earliestMs: number;
  zone: string;
}) {
  const rows = useMemo(() => periodSummary(data, earliestMs), [data, earliestMs]);
  return (
    <SectionCard title={title} aria-busy={pending || undefined}>
      {data === undefined ? (
        <div aria-hidden="true" className="flex flex-col gap-2.5">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing is planned yet.</p>
      ) : (
        <dl
          className={cn(
            "flex flex-col gap-2 text-sm transition-opacity duration-150 motion-reduce:transition-none",
            pending && "opacity-60",
          )}
        >
          {rows.map((row) => (
            <div key={row.key} className="flex items-center gap-2 text-text-2">
              {row.status ? (
                <StatusDot kind="post" status={row.status} />
              ) : row.key === "dry-run" ? (
                <StatusDot tone="amber" />
              ) : (
                <StatusDot tone="gray" className="bg-transparent ring-1 ring-status-gray" />
              )}
              <dt>{row.label}</dt>
              <dd className="ml-auto font-medium text-foreground tabular-nums">{row.count}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-4 flex items-center gap-1.5 text-muted-foreground text-xs">
        <GlobeIcon aria-hidden="true" className="size-3.5" />
        Times in {zone.replaceAll("_", " ")}
      </p>
    </SectionCard>
  );
}

/** How many approved items the rail lists. */
const READY_LIMIT = 5;

/**
 * Approved videos and posts that no post holds yet: the next ones to put on the calendar. Each
 * opens its page, where it is scheduled; an open slot in the board takes one directly.
 */
export function ReadyToSchedule({
  workspaceId,
  workspaceSlug,
}: {
  workspaceId: string;
  workspaceSlug: string;
}) {
  const filter: LibraryFilter = useMemo(
    () => ({ workspaceId, states: ["approved"], seriesId: null, from: null, to: null, q: "" }),
    [workspaceId],
  );
  const list = useInfiniteQuery(contentListQueryOptions(filter));
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const more = list.hasNextPage ? "+" : "";
  if (list.isError || (list.isSuccess && items.length === 0)) return null;

  return (
    <SectionCard
      title="Ready to schedule"
      note={list.isSuccess ? `${items.length}${more}` : undefined}
      flush
    >
      {list.isPending ? (
        <div aria-hidden="true" className="flex flex-col gap-3 px-(--card-pad) pb-4">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : (
        <ul className="flex flex-col px-2 pb-2">
          {items.slice(0, READY_LIMIT).map((item) => (
            <li key={item.id}>
              <ItemLink
                itemId={item.id}
                from={{ key: "calendar" }}
                workspace={workspaceSlug}
                className="flex items-center gap-3 rounded-md p-2.5 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Poster preview={item.preview} format={item.format} className="w-9" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="line-clamp-2 font-medium text-foreground text-sm leading-snug">
                    {item.title}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {formatLabel(item.format)}
                    {item.durationMs !== null ? ` · ${formatDuration(item.durationMs)}` : ""}
                  </span>
                </span>
              </ItemLink>
            </li>
          ))}
        </ul>
      )}
      {list.isSuccess ? (
        <p className="mx-(--card-pad) border-t pt-3 pb-4 text-muted-foreground text-xs">
          Pick an open slot in the calendar to place one, or open it to choose a time.
        </p>
      ) : null}
    </SectionCard>
  );
}
