import {
  type ApprovalItem,
  type ApprovalItemsPage,
  type Channel,
  REVIEW_COMMENT_MAX_LENGTH,
  type ScheduledPost,
  type Series,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Kbd } from "@loomcast/ui/components/kbd";
import { StatusPill } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Textarea } from "@loomcast/ui/components/textarea";
import { cn } from "@loomcast/ui/lib/cn";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CalendarClockIcon,
  CheckIcon,
  ClipboardCheckIcon,
  MessageSquareWarningIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { type SectionTab, SectionTabs } from "@/components/SectionTabs";
import { TablePagination } from "@/components/TablePagination";
import { channelLabel, PlatformDot, platformLabel } from "@/features/channels/platforms";
import { channelsQueryOptions } from "@/features/channels/queries";
import { formatDuration } from "@/features/library/format";
import { useSeriesOptions } from "@/features/library/queries";
import { FormatIcon, formatLabel } from "@/features/post-formats/FormatBadge";
import { deadlineOf } from "@/features/review-queue/deadline";
import { Poster } from "@/features/review-queue/Poster";
import { useQueueKeys } from "@/features/review-queue/use-queue-keys";
import { useWorkspaceParam } from "@/features/workspace/current";
import { formatDateTime } from "@/lib/format";
import { type PageSearch, pageOf, usePagedQuery } from "@/lib/page-search";
import { useNow } from "@/lib/use-now";
import { type CountdownTone, slotCountdown } from "./countdown";
import {
  APPROVALS_PAGE_SIZE_DEFAULT,
  approvalsPageQueryOptions,
  type Decision,
  missedPostsPageQueryOptions,
  useApprovalsLive,
  useDecide,
} from "./queries";
import { RescheduleDialog } from "./RescheduleDialog";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Only a passed or near slot takes a colour; the rest stays quiet. */
const TONES: Record<CountdownTone, string> = {
  red: "text-destructive",
  amber: "text-warning",
  blue: "text-text-2",
  gray: "text-muted-foreground",
};

const ROW_LINK = "a[data-queue-link]";
const VIDEOS = ["video", "videos"] as const;
const MISSED = ["missed post", "missed posts"] as const;
const countFormat = new Intl.NumberFormat();

/** The Review page's tabs: videos waiting for a decision, and posts that missed their slot. */
export type ReviewTab = "waiting" | "missed";

export interface ReviewSearch extends PageSearch {
  /** The open tab; To review stays out of the address. */
  tab?: "missed" | undefined;
}

/**
 * The Review page: the workspace's videos in review with the time left before their first slot,
 * nearest first, approved or sent back from the row; and, on its own tab, posts whose time came
 * before their video was approved, to reschedule. Each tab is a list read in numbered pages whose
 * tab, page and size live in the address. A decision takes its row off the page at once and the
 * page is read again, so the next videos move up and the counts follow.
 */
export function ApprovalsInbox({
  workspaceId,
  search,
  onTabChange,
}: {
  workspaceId: string;
  search: ReviewSearch;
  onTabChange: (tab: ReviewTab) => void;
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

  const missedTotal = waiting.data?.missedTotal ?? 0;
  const tabs: SectionTab[] = [
    { value: "waiting", label: "To review", count: waiting.data?.total ?? 0 },
    {
      value: "missed",
      label: "Missed posts",
      count: missedTotal,
      ...(missedTotal > 0 ? { countTone: "destructive" as const } : {}),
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
 * Once a new page shows, the list starts at its top when the reader had scrolled past it, as the
 * library's table does.
 */
function useTopOnNewPage(sectionRef: RefObject<HTMLElement | null>, shownPage: number | undefined) {
  const lastPage = useRef(shownPage);
  useEffect(() => {
    if (shownPage === undefined || shownPage === lastPage.current) return;
    const first = lastPage.current === undefined;
    lastPage.current = shownPage;
    const section = sectionRef.current;
    if (!first && section && section.getBoundingClientRect().top < 0) {
      section.scrollIntoView({ block: "start" });
    }
  }, [sectionRef, shownPage]);
}

function WaitingList({
  query,
  page,
  pageSize,
  seriesById,
  channelById,
}: {
  query: UseQueryResult<ApprovalItemsPage>;
  page: number;
  pageSize: number;
  seriesById: ReadonlyMap<string, Series>;
  channelById: Map<string, Channel>;
}) {
  const now = useNow();
  const workspaceParam = useWorkspaceParam();
  const sectionRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const data = query.data;
  const items = data?.items ?? [];
  const activeIndex = Math.max(
    0,
    items.findIndex((entry) => entry.item.id === activeId),
  );
  useQueueKeys(listRef, ROW_LINK, activeIndex);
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
          <Kbd>k</Kbd> to move, <Kbd>Enter</Kbd> to open
        </p>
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
            <RowsSkeleton />
          )
        ) : data.total === 0 ? (
          <EmptyState
            size="compact"
            icon={ClipboardCheckIcon}
            title="Nothing to review"
            description="Videos land here when they finish rendering and wait for your decision."
            action={
              <Button asChild variant="outline">
                <Link to="/w/$workspace/library" params={{ workspace: workspaceParam }}>
                  All videos
                </Link>
              </Button>
            }
          />
        ) : items.length === 0 ? (
          // The last row of a page was decided: the page is being read again.
          <RowsSkeleton />
        ) : (
          <>
            <div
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
                <ol ref={listRef} aria-label="Videos waiting for approval">
                  {items.map((entry) => (
                    <ApprovalRow
                      key={entry.item.id}
                      entry={entry}
                      now={now}
                      seriesName={
                        entry.item.seriesId
                          ? (seriesById.get(entry.item.seriesId)?.name ?? null)
                          : null
                      }
                      channelById={channelById}
                      onFocus={() => setActiveId(entry.item.id)}
                    />
                  ))}
                </ol>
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
    </>
  );
}

function MissedList({
  workspaceId,
  page,
  pageSize,
  channelById,
}: {
  workspaceId: string;
  page: number;
  pageSize: number;
  channelById: Map<string, Channel>;
}) {
  const query = usePagedQuery(
    (target) => missedPostsPageQueryOptions(workspaceId, target, pageSize),
    page,
  );
  const [rescheduling, setRescheduling] = useState<ScheduledPost | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const data = query.data;
  const pending = query.isPlaceholderData;
  useTopOnNewPage(sectionRef, pending ? undefined : data?.page);

  return (
    <>
      <section
        ref={sectionRef}
        aria-label="Missed posts"
        aria-busy={query.isPending || pending || undefined}
        className="scroll-mt-4 overflow-hidden rounded-xl bg-card shadow-card"
      >
        {data === undefined ? (
          query.isError ? (
            <ErrorState
              size="compact"
              title="Couldn't load missed posts"
              error={query.error}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          ) : (
            <RowsSkeleton />
          )
        ) : data.total === 0 ? (
          <EmptyState
            size="compact"
            icon={CalendarClockIcon}
            title="No missed posts"
            description="A post is missed when its time comes before its video is approved."
          />
        ) : data.items.length === 0 ? (
          <RowsSkeleton />
        ) : (
          <>
            <div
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
                <ol aria-label="Missed posts">
                  {data.items.map((post) => (
                    <MissedRow
                      key={post.id}
                      post={post}
                      channel={channelById.get(post.channelId)}
                      onReschedule={() => setRescheduling(post)}
                    />
                  ))}
                </ol>
              )}
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              defaultSize={APPROVALS_PAGE_SIZE_DEFAULT}
              total={data.total}
              pageCount={Math.max(1, Math.ceil(data.total / pageSize))}
              noun={MISSED}
              pending={pending}
            />
          </>
        )}
      </section>

      <RescheduleDialog
        post={rescheduling}
        channelName={
          rescheduling ? (channelById.get(rescheduling.channelId)?.displayName ?? null) : null
        }
        onClose={() => setRescheduling(null)}
      />
    </>
  );
}

function ApprovalRow({
  entry,
  now,
  seriesName,
  channelById,
  onFocus,
}: {
  entry: ApprovalItem;
  now: number;
  seriesName: string | null;
  channelById: Map<string, Channel>;
  /** The title link took focus: `j` and `k` move on from this row. */
  onFocus: () => void;
}) {
  const { item, posts, deadlineAt } = entry;
  // One mutation per row, so decisions on several rows run side by side.
  const decide = useDecide();
  const busy = decide.isPending;
  const ids = { comment: useId(), revise: useId(), error: useId() };
  const [requesting, setRequesting] = useState(false);
  const [comment, setComment] = useState("");
  const [revise, setRevise] = useState(true);
  const [missing, setMissing] = useState(false);
  // Without a slot, the target date says how urgent it is; "No slot" when there is neither.
  const countdown =
    deadlineAt === null && item.targetAt
      ? deadlineOf(item.targetAt, now)
      : slotCountdown(deadlineAt, now);
  const due = deadlineAt ?? item.targetAt;
  const context = seriesName ?? "";
  const workspaceParam = useWorkspaceParam();

  // The outcome toasts come from `useDecide`, so they show even once this row has unmounted.
  const onDecide = (input: Decision, onDone?: () => void) => {
    decide.mutate(input, { onSuccess: () => onDone?.() });
  };

  const sendChanges = () => {
    if (busy) return;
    const text = comment.trim();
    if (!text) {
      setMissing(true);
      return;
    }
    onDecide({ item, decision: "request_changes", comment: text, enqueueRevision: revise }, () =>
      setRequesting(false),
    );
  };

  return (
    <li
      className="border-divider border-t first:border-t-0"
      data-item-id={item.id}
      aria-label={item.title}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-(--card-pad) py-3">
        <Poster preview={item.preview} format={item.format} className="w-10" />
        <div className="flex min-w-0 flex-1 basis-52 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <Link
              to="/w/$workspace/content/$itemId"
              params={{ workspace: workspaceParam, itemId: item.id }}
              data-queue-link=""
              onFocus={onFocus}
              className="truncate rounded-sm font-medium text-base text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {item.title}
            </Link>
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
            {posts.length > 0 ? <span aria-hidden="true">·</span> : null}
            {posts.length > 0 ? <PostChannels posts={posts} channelById={channelById} /> : null}
          </span>
        </div>
        <span
          data-tone={countdown.tone}
          data-countdown=""
          title={due ? formatDateTime(due) : undefined}
          className={cn(
            "inline-flex shrink-0 items-center whitespace-nowrap text-sm tabular-nums max-sm:basis-full max-sm:pl-14",
            TONES[countdown.tone],
          )}
        >
          <span aria-hidden="true">{countdown.label}</span>
          <span className="sr-only">{countdown.description}</span>
        </span>
        <div className="flex shrink-0 items-center gap-1.5 max-sm:w-full max-sm:pl-14">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onDecide({ item, decision: "approve" })}
            aria-label={`Approve ${item.title}`}
          >
            <CheckIcon aria-hidden="true" />
            Approve
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            aria-expanded={requesting}
            aria-label={`Request changes to ${item.title}`}
            onClick={() => {
              setRequesting((open) => !open);
              setMissing(false);
            }}
          >
            <MessageSquareWarningIcon aria-hidden="true" />
            <span className="max-sm:hidden">Request changes</span>
            <span className="sm:hidden">Changes</span>
          </Button>
        </div>
      </div>
      {requesting ? (
        <form
          aria-label={`Request changes to ${item.title}`}
          className="flex flex-col gap-2 px-(--card-pad) pb-4 sm:pl-19"
          onSubmit={(event) => {
            event.preventDefault();
            sendChanges();
          }}
        >
          <Textarea
            id={ids.comment}
            // Opened by the user to type into straight away.
            autoFocus
            value={comment}
            rows={2}
            maxLength={REVIEW_COMMENT_MAX_LENGTH}
            placeholder="What should change? The hook runs long."
            aria-label="What should change?"
            aria-invalid={missing || undefined}
            aria-describedby={missing ? ids.error : undefined}
            onChange={(event) => {
              setComment(event.target.value);
              if (missing && event.target.value.trim()) setMissing(false);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                sendChanges();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setRequesting(false);
              }
            }}
          />
          {missing ? (
            <p id={ids.error} role="alert" className="text-small text-destructive">
              Say what should change.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label htmlFor={ids.revise} className="flex items-center gap-2 text-control">
              <input
                id={ids.revise}
                type="checkbox"
                checked={revise}
                onChange={(event) => setRevise(event.target.checked)}
                className="size-3.5 rounded-sm accent-primary"
              />
              Ask the producer to revise
            </label>
            <span className="ml-auto flex items-center gap-1.5">
              <span className="text-small text-muted-foreground max-sm:hidden">
                {isMac ? "⌘Enter" : "Ctrl+Enter"}
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setRequesting(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="outline" size="sm" disabled={busy}>
                Send
              </Button>
            </span>
          </div>
        </form>
      ) : null}
    </li>
  );
}

/** The channels an item's open posts go to, as dots; the names are in the accessible text. */
function PostChannels({
  posts,
  channelById,
}: {
  posts: readonly ScheduledPost[];
  channelById: Map<string, Channel>;
}) {
  const names = posts.map((post) => {
    const channel = channelById.get(post.channelId);
    return channel ? channelLabel(channel) : platformLabel(post.platform);
  });
  return (
    <span className="inline-flex items-center gap-1" title={names.join(", ")}>
      {posts.map((post) => (
        <PlatformDot key={post.id} platform={post.platform} />
      ))}
      <span className="sr-only">Posts on {names.join(", ")}</span>
      <span aria-hidden="true" className="max-sm:hidden">
        {posts.length === 1 ? names[0] : `${posts.length} channels`}
      </span>
    </span>
  );
}

function MissedRow({
  post,
  channel,
  onReschedule,
}: {
  post: ScheduledPost;
  channel: Channel | undefined;
  onReschedule: () => void;
}) {
  const workspaceParam = useWorkspaceParam();
  const where = channel ? channelLabel(channel) : platformLabel(post.platform);
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-divider border-t px-(--card-pad) py-3 first:border-t-0"
      data-post-id={post.id}
      aria-label={`${post.item.title} on ${where}`}
    >
      <PlatformDot platform={post.platform} className="ml-1" />
      <div className="flex min-w-0 flex-1 basis-52 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <FormatIcon format={post.item.format} label />
          <Link
            to="/w/$workspace/content/$itemId"
            params={{ workspace: workspaceParam, itemId: post.itemId }}
            className="truncate rounded-sm font-medium text-base text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {post.item.title}
          </Link>
        </span>
        <span className="truncate text-muted-foreground text-sm">
          {where} · was due{" "}
          <time dateTime={post.scheduledAt} className="tabular-nums">
            {formatDateTime(post.scheduledAt)}
          </time>
        </span>
      </div>
      <StatusPill kind="post" status={post.status} />
      <Button
        size="sm"
        variant="outline"
        onClick={onReschedule}
        aria-label={`Reschedule ${post.item.title} on ${where}`}
      >
        <CalendarClockIcon aria-hidden="true" />
        Reschedule
      </Button>
    </li>
  );
}

function RowsSkeleton() {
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
          <Skeleton className="h-3.5 w-14" />
          <Skeleton className="h-(--control-h-sm) w-40 rounded-md max-sm:hidden" />
        </div>
      ))}
    </div>
  );
}
