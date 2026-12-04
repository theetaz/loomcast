import type { Channel, ScheduledPost } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { StatusPill } from "@loomcast/ui/components/StatusPill";
import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { CalendarClockIcon } from "lucide-react";
import { useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { TablePagination } from "@/components/TablePagination";
import { channelLabel, PlatformDot, platformLabel } from "@/features/channels/platforms";
import { FormatIcon } from "@/features/post-formats/FormatBadge";
import { useWorkspaceParam } from "@/features/workspace/current";
import { formatDateTime } from "@/lib/format";
import { usePagedQuery } from "@/lib/page-search";
import { RowsSkeleton } from "./cells";
import { APPROVALS_PAGE_SIZE_DEFAULT, missedPostsPageQueryOptions } from "./queries";
import { RescheduleDialog } from "./RescheduleDialog";
import { useTopOnNewPage } from "./use-top-on-new-page";

const MISSED = ["missed post", "missed posts"] as const;

/**
 * The Missed posts tab: posts whose time came before their video was approved, most recent first,
 * each rescheduled from its row. A list read in numbered pages, like the videos to review.
 */
export function MissedList({
  workspaceId,
  page,
  pageSize,
  channelById,
}: {
  workspaceId: string;
  page: number;
  pageSize: number;
  channelById: ReadonlyMap<string, Channel>;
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
