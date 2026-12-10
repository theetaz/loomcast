import type { ApprovalItem, Channel, ContentItem, ScheduledPost } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQueryClient } from "@tanstack/react-query";
import { PlayIcon, TriangleAlertIcon } from "lucide-react";
import { type KeyboardEvent, useCallback } from "react";
import { archiveWords } from "@/features/asset-archive/ArchiveMark";
import { channelLabel, PlatformDot, platformLabel } from "@/features/channels/platforms";
import { ItemLink } from "@/features/content-item/ItemLink";
import { contentItemQueryOptions } from "@/features/content-item/queries";
import { formatDuration } from "@/features/library/format";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { deadlineOf } from "@/features/review-queue/deadline";
import { Poster } from "@/features/review-queue/Poster";
import { formatDateTime } from "@/lib/format";
import { type CountdownTone, slotCountdown } from "./countdown";

/**
 * The pieces a video in review shows wherever it is listed: its title link, the time left before
 * its slot and the channels it posts to. The table rows and the grid cards both build from these.
 */

/** Marks the title links that `j` and `k` move between (`useQueueKeys`). */
export const ROW_LINK = "a[data-queue-link]";

/** Marks the button that opened the quick-look player, where focus returns when it closes. */
export const WATCH_BUTTON = "[data-watch-button]";

/**
 * Reads a video's detail (for its render) ahead of a click: on hover and focus of what plays it.
 * The list items carry the poster, not the render.
 */
export function usePrefetchItem(): (itemId: string) => void {
  const queryClient = useQueryClient();
  return useCallback(
    (itemId) => void queryClient.prefetchQuery(contentItemQueryOptions(itemId)),
    [queryClient],
  );
}

/** Opens the quick-look player from a title link: Space, as Enter opens the page. */
export function watchOnSpace(onWatch: () => void) {
  return (event: KeyboardEvent<HTMLAnchorElement>) => {
    if (event.key !== " " || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
      return;
    }
    // Space would scroll the page.
    event.preventDefault();
    onWatch();
  };
}

/** The table's thumbnail: a button that opens the quick-look player, with a play glyph on hover. */
export function WatchThumbnail({ entry, onWatch }: { entry: ApprovalItem; onWatch: () => void }) {
  const { item } = entry;
  const prefetch = usePrefetchItem();
  return (
    <button
      type="button"
      data-watch-button=""
      aria-label={`Watch ${item.title}`}
      title="Watch"
      onClick={onWatch}
      onPointerEnter={() => prefetch(item.id)}
      onFocus={() => prefetch(item.id)}
      className="group/watch relative shrink-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Poster preview={item.preview} format={item.format} className="w-10" />
      <span
        aria-hidden="true"
        className="absolute inset-0 grid place-items-center rounded-sm bg-black/40 opacity-0 transition-opacity duration-150 group-hover/watch:opacity-100 group-focus-visible/watch:opacity-100 motion-reduce:transition-none"
      >
        <PlayIcon className="size-4 fill-white text-white" />
      </span>
    </button>
  );
}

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
  onKeyDown,
  lines = 1,
  className,
}: {
  entry: ApprovalItem;
  /** The title link took focus: `j` and `k` move on from this video. */
  onFocus: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLAnchorElement>) => void;
  /** One line, truncated (the table), or up to two (the grid's cards). */
  lines?: 1 | 2;
  className?: string;
}) {
  const { item } = entry;
  return (
    <span className={cn("flex min-w-0 gap-1.5", lines === 1 ? "items-center" : "items-start")}>
      <ItemLink
        itemId={item.id}
        from={{ key: "review" }}
        data-queue-link=""
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        className={cn(
          "rounded-sm font-medium text-base text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
          lines === 1 ? "truncate" : "line-clamp-2 break-words",
          className,
        )}
      >
        {item.title}
        {item.preview?.archive ? (
          <span className="sr-only"> {archiveWords(item.preview.archive)}</span>
        ) : null}
      </ItemLink>
      {item.lastError ? (
        <span title={item.lastError.message} className="inline-flex shrink-0 text-destructive">
          <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Last step failed: {item.lastError.message}</span>
        </span>
      ) : null}
    </span>
  );
}

/** "Reel · v2 · 0:58": the format, the version and the length when there is one. */
export function ItemFacts({ item }: { item: ContentItem }) {
  return (
    <>
      <span data-format={item.format}>{formatLabel(item.format)}</span>
      <span aria-hidden="true">·</span>
      <span className="tabular-nums">v{item.versionNo}</span>
      {item.durationMs !== null ? (
        <>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formatDuration(item.durationMs)}</span>
        </>
      ) : null}
    </>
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

const SKELETON_KEYS = Array.from({ length: 100 }, (_, index) => `row-${index}`);

/**
 * Placeholder for one page of `ReviewTable`: its header row, then `rows` rows built like a video's
 * (the same padding and 9:16 thumbnail, so the same height), so the table takes exactly its place.
 */
export function ReviewRowsSkeleton({ rows }: { rows: number }) {
  return (
    <div aria-hidden="true" data-skeleton="">
      <div className="border-divider border-b">
        <div className="h-9" />
      </div>
      {SKELETON_KEYS.slice(0, rows).map((key, index) => (
        <div
          key={key}
          className="flex items-center gap-4 border-divider border-b px-(--card-pad) py-2 last:border-b-0"
        >
          <Skeleton className="aspect-reel w-10 shrink-0 rounded-sm" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className={cn("h-3.5", index % 2 ? "w-2/5" : "w-1/2")} />
            <Skeleton className="h-3 w-40" />
          </div>
          <Skeleton className="h-3.5 w-14 max-sm:hidden" />
          <Skeleton className="h-(--control-h-sm) w-40 rounded-md max-sm:w-20" />
        </div>
      ))}
    </div>
  );
}
