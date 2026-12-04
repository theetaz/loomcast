import type { ApprovalItemsPage, Channel, Series } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Kbd } from "@loomcast/ui/components/kbd";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ClipboardCheckIcon, LayoutGridIcon, Rows3Icon } from "lucide-react";
import { useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { type SectionTab, SectionTabs } from "@/components/SectionTabs";
import { TablePagination } from "@/components/TablePagination";
import { channelsQueryOptions } from "@/features/channels/queries";
import { useSeriesOptions } from "@/features/library/queries";
import { useQueueKeys } from "@/features/review-queue/use-queue-keys";
import { useWorkspaceParam } from "@/features/workspace/current";
import { type PageSearch, pageOf, usePagedQuery } from "@/lib/page-search";
import { useNow } from "@/lib/use-now";
import { ReviewRowsSkeleton, ROW_LINK, WATCH_BUTTON } from "./cells";
import { useDecisionFocus } from "./decision-focus";
import { MissedList } from "./MissedList";
import {
  APPROVALS_PAGE_SIZE_DEFAULT,
  approvalsPageQueryOptions,
  useApprovalsLive,
} from "./queries";
import { ReviewGrid, ReviewGridSkeleton } from "./ReviewGrid";
import { ReviewPlayerDialog } from "./ReviewPlayerDialog";
import { ReviewTable } from "./ReviewTable";
import { useReviewActions } from "./review-actions";
import { useTopOnNewPage } from "./use-top-on-new-page";
import { type ReviewView, useReviewView } from "./view-preference";

const VIDEOS = ["video", "videos"] as const;
const countFormat = new Intl.NumberFormat();

/** The Review page's tabs: videos waiting for a decision, and posts that missed their slot. */
export type ReviewTab = "waiting" | "missed";

export interface ReviewSearch extends PageSearch {
  /** The open tab; To review stays out of the address. */
  tab?: "missed" | undefined;
  /** The video open in the quick-look player. */
  watch?: string | undefined;
}

/**
 * The Review page: the workspace's videos in review with the time left before their first slot,
 * nearest first, decided from the row or its actions menu; and, on its own tab, posts whose time came
 * before their video was approved, to reschedule. Each tab is a list read in numbered pages whose
 * tab, page and size live in the address. A decision takes its row off the page at once and the
 * page is read again, so the next videos move up and the counts follow.
 */
export function ApprovalsInbox({
  workspaceId,
  search,
  onTabChange,
  onWatch,
}: {
  workspaceId: string;
  search: ReviewSearch;
  onTabChange: (tab: ReviewTab) => void;
  /** Opens the quick-look player on a video (pushed), steps or closes it (replaced). */
  onWatch: (itemId: string | null, replace: boolean) => void;
}) {
  useApprovalsLive();
  const tab: ReviewTab = search.tab === "missed" ? "missed" : "waiting";
  const { page, pageSize } = pageOf(search, APPROVALS_PAGE_SIZE_DEFAULT);
  // The waiting list's answer carries both tabs' counts; under Missed posts its first page (the
  // one a switch back opens) is read for them.
  const waiting = usePagedQuery(
    (target) => approvalsPageQueryOptions(workspaceId, target, pageSize),
    tab === "waiting" ? page : 1,
  );
  const channels = useQuery(channelsQueryOptions(workspaceId));
  const { byId: seriesById } = useSeriesOptions(workspaceId);
  const channelById = new Map((channels.data?.items ?? []).map((channel) => [channel.id, channel]));

  // `null` until the first answer: the tabs keep the counts' place while they load.
  const missedTotal = waiting.data ? waiting.data.missedTotal : null;
  const tabs: SectionTab[] = [
    { value: "waiting", label: "To review", count: waiting.data ? waiting.data.total : null },
    {
      value: "missed",
      label: "Missed posts",
      count: missedTotal,
      ...(missedTotal ? { countTone: "destructive" as const } : {}),
    },
  ];

  return (
    <SectionTabs
      label="Review sections"
      tabs={tabs}
      value={tab}
      onValueChange={(value) => {
        if (value !== tab) onTabChange(value as ReviewTab);
      }}
    >
      {tab === "waiting" ? (
        <WaitingList
          query={waiting}
          page={page}
          pageSize={pageSize}
          seriesById={seriesById}
          channelById={channelById}
          watchId={search.watch}
          onWatch={onWatch}
        />
      ) : (
        <MissedList
          workspaceId={workspaceId}
          page={page}
          pageSize={pageSize}
          channelById={channelById}
        />
      )}
    </SectionTabs>
  );
}

/**
 * The To review tab: the count line, the section's loading, empty and error states and the paging
 * around one page of videos, which `ReviewTable` lists, and the decisions on them.
 */
function WaitingList({
  query,
  page,
  pageSize,
  seriesById,
  channelById,
  watchId,
  onWatch,
}: {
  query: UseQueryResult<ApprovalItemsPage>;
  page: number;
  pageSize: number;
  seriesById: ReadonlyMap<string, Series>;
  channelById: ReadonlyMap<string, Channel>;
  watchId: string | undefined;
  onWatch: (itemId: string | null, replace: boolean) => void;
}) {
  const now = useNow();
  const workspaceParam = useWorkspaceParam();
  // Both views read the same page, so switching keeps the page, the size and the counts.
  const [view, setView] = useReviewView();
  const View = view === "grid" ? ReviewGrid : ReviewTable;
  const skeleton =
    view === "grid" ? (
      <ReviewGridSkeleton cards={pageSize} />
    ) : (
      <ReviewRowsSkeleton rows={pageSize} />
    );
  const sectionRef = useRef<HTMLElement>(null);
  // The view's container: `j` and `k` move between the title links inside it.
  const listRef = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const data = query.data;
  const items = data?.items ?? [];
  const activeIndex = Math.max(
    0,
    items.findIndex((entry) => entry.item.id === activeId),
  );
  useQueueKeys(listRef, ROW_LINK, activeIndex);
  const focus = useDecisionFocus(sectionRef, items);
  const actions = useReviewActions({
    onWatch: (itemId) => onWatch(itemId, false),
    onDecide: focus.begin,
    onFailed: focus.fail,
    onDialogClosed: focus.afterDialog,
  });
  useTopOnNewPage(sectionRef, query.isPlaceholderData ? undefined : data?.page);
  const pending = query.isPlaceholderData;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {data ? (
          <p className="text-muted-foreground text-sm tabular-nums" aria-live="polite">
            {`${countFormat.format(data.total)} ${data.total === 1 ? "video" : "videos"} waiting`}
            {data.dueSoon > 0 ? (
              <span className="text-warning"> · {data.dueSoon} due within a day</span>
            ) : null}
          </p>
        ) : null}
        <p className="ml-auto hidden items-center gap-1 text-muted-foreground text-xs md:flex">
          <Kbd>j</Kbd>
          <Kbd>k</Kbd> to move, <Kbd>Space</Kbd> to watch, <Kbd>Enter</Kbd> to open
        </p>
        <ToggleGroup
          type="single"
          size="sm"
          value={view}
          onValueChange={(value) => {
            if (value) setView(value as ReviewView);
          }}
          aria-label="View"
          className="max-md:ml-auto"
        >
          <ToggleGroupItem value="table" title="Table" aria-label="Table">
            <Rows3Icon aria-hidden="true" />
          </ToggleGroupItem>
          <ToggleGroupItem value="grid" title="Grid" aria-label="Grid">
            <LayoutGridIcon aria-hidden="true" />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <section
        ref={sectionRef}
        aria-label="Review queue"
        aria-busy={query.isPending || pending || undefined}
        className="scroll-mt-4 overflow-hidden rounded-xl bg-card shadow-card"
      >
        {data === undefined ? (
          query.isError ? (
            <ErrorState
              size="compact"
              title="Couldn't load the videos in review"
              error={query.error}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          ) : (
            skeleton
          )
        ) : data.total === 0 ? (
          <EmptyState
            size="compact"
            icon={ClipboardCheckIcon}
            title="Nothing to review"
            description="Videos land here when they finish rendering and wait for your decision."
            action={
              <Button asChild variant="outline">
                <Link
                  to="/w/$workspace/library"
                  params={{ workspace: workspaceParam }}
                  data-empty-action=""
                >
                  All videos
                </Link>
              </Button>
            }
          />
        ) : items.length === 0 ? (
          // The last row of a page was decided: the page is being read again.
          skeleton
        ) : (
          <>
            <div
              ref={listRef}
              className={cn(
                "transition-opacity duration-150 motion-reduce:transition-none",
                pending && "pointer-events-none opacity-60",
              )}
            >
              {query.isError ? (
                <ErrorState
                  size="compact"
                  title={`Couldn't load page ${page}`}
                  error={query.error}
                  onRetry={() => void query.refetch()}
                  retrying={query.isFetching}
                />
              ) : (
                <View
                  items={items}
                  now={now}
                  seriesById={seriesById}
                  channelById={channelById}
                  actions={actions}
                  onRowFocus={setActiveId}
                />
              )}
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              defaultSize={APPROVALS_PAGE_SIZE_DEFAULT}
              total={data.total}
              pageCount={Math.max(1, Math.ceil(data.total / pageSize))}
              noun={VIDEOS}
              pending={pending}
            />
          </>
        )}
      </section>
      <ReviewPlayerDialog
        items={items}
        settled={data !== undefined && !pending && !query.isFetching}
        watchId={watchId}
        now={now}
        seriesById={seriesById}
        channelById={channelById}
        actions={actions}
        onWatch={onWatch}
        onCloseFocus={(itemId, index, event) => {
          // Back to the thumbnail that opened it; its row gone, the row now at its place.
          event.preventDefault();
          const section = sectionRef.current;
          const row = section?.querySelector(`[data-item-id="${itemId}"]`);
          const links = Array.from(section?.querySelectorAll<HTMLElement>(ROW_LINK) ?? []);
          const target =
            row?.querySelector<HTMLElement>(WATCH_BUTTON) ??
            links[Math.min(index, links.length - 1)] ??
            document.querySelector<HTMLElement>("[role=tab][aria-selected=true]");
          target?.focus();
        }}
      />
      {actions.dialogs}
    </>
  );
}
