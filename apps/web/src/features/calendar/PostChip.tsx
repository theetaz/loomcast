import { useDraggable } from "@dnd-kit/core";
import type { Channel, ScheduledPost } from "@loomcast/contracts";
import { StatusDot, statusStyle } from "@loomcast/ui/components/StatusPill";
import { cn } from "@loomcast/ui/lib/cn";
import { ClockIcon, FlaskConicalIcon, TriangleAlertIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  useLayoutEffect,
} from "react";
import { archiveWords } from "@/features/asset-archive/ArchiveMark";
import { PlatformDot, platformLabel } from "@/features/channels/platforms";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { Poster } from "@/features/review-queue/Poster";
import { useBoard } from "./board-context";
import { isPendingFocus, restorePostFocus } from "./focus-return";
import { isPublishedDryRun, isReschedulable } from "./model";
import { longDayLabel } from "./time";

/**
 * What a screen reader hears for a chip: title, channel, day and time, and state. A post other than
 * a Reel (the studio's videos) also names its format, and a post that goes out in another format
 * than its item's (a long Reel posted to Facebook as a video) says why.
 */
export function postSummary(post: ScheduledPost, when: string, channel: Channel | undefined) {
  const where = channel
    ? `${channel.displayName} (${platformLabel(post.platform)})`
    : platformLabel(post.platform);
  const format = post.item.format === "reel" ? "" : `${formatLabel(post.item.format)} on `;
  const publishAs = post.publishAs ? ` ${post.publishAs.reason}` : "";
  const archive = post.item.preview?.archive;
  const stored = archive ? ` ${archiveWords(archive)}.` : "";
  const state = isPublishedDryRun(post) ? "Dry run" : statusStyle("post", post.status).label;
  return `${post.item.title}. ${format}${where}, ${when}. ${state}.${publishAs}${stored}`;
}

/**
 * How a chip draws. `card` is a whole post in a week cell (poster, time, title and channel); `row`
 * is one channel of a card that several posts of the same video share; `compact` is a month line.
 */
export type ChipVariant = "card" | "row" | "compact";

export interface PostChipProps {
  post: ScheduledPost;
  /** The local day and `HH:mm` in the board's zone. */
  day: string;
  time: string;
  variant?: ChipVariant;
}

/**
 * A post on the board. Posts that can move are draggable; the rest (and posts whose move is still
 * saving) only open their video. One element either way, so focus survives the switch.
 */
export function PostChip({ post, day, time, variant = "card" }: PostChipProps) {
  const board = useBoard();
  const busy = board.saving.has(post.id);
  const draggable = isReschedulable(post) && !busy;
  // A chip that mounts for a post waiting for focus (it just moved cells) takes it back.
  useLayoutEffect(() => {
    if (isPendingFocus(post.id)) restorePostFocus();
  }, [post.id]);
  const { attributes, listeners, setNodeRef } = useDraggable({
    id: post.id,
    data: { post, variant },
    disabled: !draggable,
  });

  return (
    <ChipButton
      ref={setNodeRef}
      post={post}
      day={day}
      time={time}
      variant={variant}
      channel={board.channels.get(post.channelId)}
      draggable={draggable}
      dimmed={board.drag?.post.id === post.id}
      busy={busy}
      {...(draggable ? { ...attributes, ...listeners } : {})}
      // Keyboard clicks (Space after a drop, Enter) have no detail; Enter opens the video below.
      onClick={(event) => {
        if (event.detail > 0 && !board.drag) board.onOpenPost(post);
      }}
      onKeyDown={(event) => {
        if (draggable) listeners?.onKeyDown?.(event);
        if (event.key === "Enter" && !event.defaultPrevented && !board.drag) {
          event.preventDefault();
          board.onOpenPost(post);
        }
      }}
    />
  );
}

interface ChipButtonProps extends Omit<ComponentProps<"button">, "children"> {
  post: ScheduledPost;
  day: string;
  time: string;
  channel: Channel | undefined;
  variant: ChipVariant;
  draggable?: boolean;
  /** The original stays in place, faded, while its copy is dragged. */
  dimmed?: boolean;
  busy?: boolean;
  ref?: Ref<HTMLButtonElement>;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

const SHAPES: Record<ChipVariant, string> = {
  card: "flex-col overflow-hidden rounded-md bg-card shadow-card hover:bg-muted",
  row: "h-7 items-center gap-1.5 rounded-sm px-1.5 hover:bg-muted",
  compact: "h-6 items-center gap-1.5 rounded-sm px-1.5 hover:bg-muted",
};

function ChipButton({
  post,
  day,
  time,
  channel,
  variant,
  draggable = false,
  dimmed = false,
  busy = false,
  className,
  ...props
}: ChipButtonProps) {
  return (
    <button
      type="button"
      data-post-chip={post.id}
      data-status={post.status}
      aria-label={postSummary(post, `${longDayLabel(day)}, ${time}`, channel)}
      aria-busy={busy || undefined}
      title={post.publishAs?.reason}
      className={cn(
        "relative flex w-full min-w-0 select-none text-left outline-none",
        "transition-[background-color,opacity] focus-visible:ring-2 focus-visible:ring-ring",
        draggable ? "cursor-grab touch-manipulation" : "cursor-pointer",
        dimmed && "opacity-40",
        busy && "opacity-70",
        SHAPES[variant],
        className,
      )}
      {...props}
    >
      <ChipBody post={post} time={time} variant={variant} />
    </button>
  );
}

/**
 * The poster with the time over its corner, and the title under it; a post without a poster (a
 * composed one) shows the time above its title instead. Decorative for readers: the chips say it.
 */
export function CardHead({ post, time }: { post: ScheduledPost; time: string }) {
  const poster = post.item.preview;
  return (
    <span aria-hidden="true" className="flex w-full flex-col">
      {poster ? (
        <span className="relative block w-full">
          <Poster
            preview={poster}
            format={post.item.format}
            className="aspect-video w-full rounded-none ring-0"
          />
          <span className="absolute top-1 left-1 rounded-xs bg-media/75 px-1 font-medium text-2xs text-media-foreground tabular-nums">
            {time}
          </span>
        </span>
      ) : (
        <span className="px-2 pt-1.5 font-medium text-2xs text-text-2 tabular-nums">{time}</span>
      )}
      <span
        className={cn(
          "line-clamp-2 px-2 font-medium text-foreground text-xs leading-snug",
          poster ? "pt-1.5" : "pt-0.5",
        )}
      >
        {post.item.title}
      </span>
    </span>
  );
}

function ChipBody({
  post,
  time,
  variant,
}: {
  post: ScheduledPost;
  time: string;
  variant: ChipVariant;
}) {
  if (variant === "compact") {
    return (
      <>
        <PlatformDot platform={post.platform} />
        {/* Phones leave room for the title rather than the time. */}
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums max-sm:hidden">
          {time}
        </span>
        <span className="min-w-0 flex-1 truncate text-foreground text-xs">{post.item.title}</span>
        <PostState post={post} iconOnly />
      </>
    );
  }
  if (variant === "row") return <ChannelLine post={post} />;
  return (
    <>
      <CardHead post={post} time={time} />
      <span className="flex h-7 w-full items-center gap-1.5 px-2">
        <ChannelLine post={post} />
      </span>
    </>
  );
}

/**
 * The channel's platform, the format the post goes out in when it is not its item's, and, when it
 * is not the usual one, the post's state.
 */
function ChannelLine({ post }: { post: ScheduledPost }) {
  return (
    <>
      <PlatformDot platform={post.platform} />
      <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
        {platformLabel(post.platform)}
        {post.publishAs ? ` · as ${formatLabel(post.publishAs.format).toLowerCase()}` : null}
      </span>
      <PostState post={post} />
    </>
  );
}

/**
 * A post's state, quietly: a published post shows nothing (or a flask for a dry run), a queued one
 * a small clock, and only states that need a look (publishing, planned, failed, missed) say so in
 * words. The chip's accessible name always says the state.
 */
export function PostState({ post, iconOnly = false }: { post: ScheduledPost; iconOnly?: boolean }) {
  const { label } = statusStyle("post", post.status);
  if (post.status === "published") {
    return isPublishedDryRun(post) ? (
      <FlaskConicalIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
    ) : null;
  }
  if (post.status === "queued") {
    return <ClockIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />;
  }
  const alarming = post.status === "failed" || post.status === "missed";
  return (
    <span
      data-state={post.status}
      className={cn(
        "flex shrink-0 items-center gap-1 text-2xs",
        alarming ? "text-status-red" : "text-text-2",
      )}
    >
      {alarming ? (
        <TriangleAlertIcon aria-hidden="true" className="size-3" />
      ) : (
        <StatusDot kind="post" status={post.status} />
      )}
      {iconOnly ? null : label}
    </span>
  );
}

/**
 * The copy that follows the pointer. It lifts (scale 1.02 and a deeper shadow) when the drag
 * starts; under reduced motion only the shadow changes.
 */
export function LiftedChip({ post, time, variant = "card" }: Omit<PostChipProps, "day">) {
  return (
    <div
      aria-hidden="true"
      data-drag-overlay=""
      className={cn(
        "flex w-full min-w-0 cursor-grabbing select-none bg-card",
        "scale-102 shadow-pop transition-[scale,box-shadow] duration-menu-in ease-out",
        "starting:scale-100 starting:shadow-card motion-reduce:scale-100",
        SHAPES[variant],
      )}
    >
      <ChipBody post={post} time={time} variant={variant} />
    </div>
  );
}
