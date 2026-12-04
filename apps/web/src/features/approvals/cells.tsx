import type { ApprovalItem, Channel, ScheduledPost } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { TriangleAlertIcon } from "lucide-react";
import { channelLabel, PlatformDot, platformLabel } from "@/features/channels/platforms";
import { deadlineOf } from "@/features/review-queue/deadline";
import { useWorkspaceParam } from "@/features/workspace/current";
import { formatDateTime } from "@/lib/format";
import { type CountdownTone, slotCountdown } from "./countdown";

/**
 * The pieces a video in review shows wherever it is listed: its title link, the time left before
 * its slot and the channels it posts to. The table rows and the grid cards both build from these.
 */

/** Marks the title links that `j` and `k` move between (`useQueueKeys`). */
export const ROW_LINK = "a[data-queue-link]";

/** Only a passed or near slot takes a colour; the rest stays quiet. */
const TONES: Record<CountdownTone, string> = {
  red: "text-destructive",
  amber: "text-warning",
  blue: "text-text-2",
  gray: "text-muted-foreground",
};

/** The video's title, linking to its page, and a warning when its last step failed. */
export function TitleLink({
  entry,
  onFocus,
}: {
  entry: ApprovalItem;
  /** The title link took focus: `j` and `k` move on from this video. */
  onFocus: () => void;
}) {
  const { item } = entry;
  const workspaceParam = useWorkspaceParam();
  return (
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
        <span title={item.lastError.message} className="inline-flex shrink-0 text-destructive">
          <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Last step failed: {item.lastError.message}</span>
        </span>
      ) : null}
    </span>
  );
}

/**
 * The time left before the video's first slot, coloured by how near it is. Without a slot the
 * target date says how urgent it is; "No slot" when there is neither. The full date is the title.
 */
export function SlotCountdown({
  entry,
  now,
  className,
}: {
  entry: ApprovalItem;
  now: number;
  className?: string;
}) {
  const { item, deadlineAt } = entry;
  const countdown =
    deadlineAt === null && item.targetAt
      ? deadlineOf(item.targetAt, now)
      : slotCountdown(deadlineAt, now);
  const due = deadlineAt ?? item.targetAt;
  return (
    <span
      data-tone={countdown.tone}
      data-countdown=""
      title={due ? formatDateTime(due) : undefined}
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap text-sm tabular-nums",
        TONES[countdown.tone],
        className,
      )}
    >
      <span aria-hidden="true">{countdown.label}</span>
      <span className="sr-only">{countdown.description}</span>
    </span>
  );
}

/** The channels an item's open posts go to, as dots; the names are in the accessible text. */
export function PostChannels({
  posts,
  channelById,
}: {
  posts: readonly ScheduledPost[];
  channelById: ReadonlyMap<string, Channel>;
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

/** Placeholder rows while a list's page is read. */
export function RowsSkeleton() {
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
