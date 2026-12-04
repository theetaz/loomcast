import type { ApprovalItem, Channel } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import {
  CheckIcon,
  LoaderCircleIcon,
  Maximize2Icon,
  MessageSquareWarningIcon,
  PlayIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { contentItemQueryOptions } from "@/features/content-item/queries";
import { formatDuration } from "@/features/library/format";
import { ReelPlayer, type ReelPlayerHandle } from "@/features/player/ReelPlayer";
import { Poster } from "@/features/review-queue/Poster";
import { PostChannels, SlotCountdown, TitleLink, usePrefetchItem, watchOnSpace } from "./cells";
import { keepNativeContextMenu, ReviewContextMenu, ReviewRowMenu } from "./ReviewItemMenu";
import type { ReviewActions } from "./review-actions";

/**
 * A video in review as a card: its poster plays in place (one video at a time on the page, and
 * it pauses when the card scrolls away), the expand button opens quick look, and Approve and
 * Request changes decide it. The title links to the video's page; it is not stretched over the
 * card, because the picture plays.
 */
export function ReviewCard({
  entry,
  now,
  seriesName,
  channelById,
  actions,
  onFocus,
}: {
  entry: ApprovalItem;
  now: number;
  seriesName: string | null;
  channelById: ReadonlyMap<string, Channel>;
  actions: ReviewActions;
  onFocus: () => void;
}) {
  const { item, posts } = entry;
  const busy = actions.isPending(item.id);
  const prefetch = usePrefetchItem();
  // Read once Play is pressed (usually cached by then from the hover).
  const [wantsPlay, setWantsPlay] = useState(false);
  const detail = useQuery({ ...contentItemQueryOptions(item.id), enabled: wantsPlay });
  const renderId = detail.data?.currentVersion.renderAssetId ?? null;
  const posterId = detail.data?.currentVersion.posterAssetId ?? null;
  // A video without a length has no render; one whose detail says so neither.
  const playable = item.durationMs !== null && (detail.data === undefined || renderId !== null);
  const playing = wantsPlay && renderId !== null;
  const playerRef = useRef<ReelPlayerHandle>(null);
  const mediaRef = useRef<HTMLDivElement>(null);

  // A card that scrolls out of view pauses.
  useEffect(() => {
    const media = mediaRef.current;
    if (!playing || !media || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((change) => !change.isIntersecting)) playerRef.current?.pause();
    });
    observer.observe(media);
    return () => observer.disconnect();
  }, [playing]);

  return (
    <ReviewContextMenu entry={entry} actions={actions}>
      <li
        data-item-id={item.id}
        aria-label={item.title}
        className="@container/card flex min-w-0 flex-col rounded-lg border bg-card shadow-card data-[state=open]:border-input"
      >
        {/* A playing video keeps the browser's own menu. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: only stops the row's menu for the video inside. */}
        <div ref={mediaRef} className="relative" onContextMenu={keepNativeContextMenu}>
          {playing && renderId ? (
            <ReelPlayer
              ref={playerRef}
              assetId={renderId}
              posterAssetId={posterId}
              title={item.title}
              controls="compact"
              autoPlay
              frameClassName="rounded-none rounded-t-lg shadow-none"
              actions={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Expand ${item.title}`}
                  // Focus comes back here when quick look closes.
                  data-watch-button=""
                  title="Open in quick look"
                  onClick={() => {
                    playerRef.current?.pause();
                    actions.watch(item);
                  }}
                  className="bg-black/55 text-white hover:bg-black/70 hover:text-white"
                >
                  <Maximize2Icon aria-hidden="true" />
                </Button>
              }
            />
          ) : (
            <>
              <Poster
                preview={item.preview}
                format={item.format}
                className="w-full rounded-none rounded-t-lg ring-0"
                iconClassName="size-6"
              />
              {playable ? (
                <button
                  type="button"
                  aria-label={`Play ${item.title}`}
                  aria-busy={wantsPlay || undefined}
                  onPointerEnter={() => prefetch(item.id)}
                  onFocus={() => prefetch(item.id)}
                  onClick={() => setWantsPlay(true)}
                  className="absolute top-1/2 left-1/2 grid size-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white outline-none transition-colors hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  {wantsPlay ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="size-5 animate-spin motion-reduce:animate-none"
                    />
                  ) : (
                    <PlayIcon aria-hidden="true" className="size-5 translate-x-px fill-current" />
                  )}
                </button>
              ) : null}
              {item.durationMs !== null ? (
                <span className="absolute right-1.5 bottom-1.5 rounded-sm bg-background/85 px-1 text-foreground text-xs tabular-nums">
                  <span className="sr-only">Length </span>
                  {formatDuration(item.durationMs)}
                </span>
              ) : null}
            </>
          )}
          <SlotCountdown
            entry={entry}
            now={now}
            className="pointer-events-none absolute top-1.5 left-1.5 z-20 rounded-sm bg-background/85 px-1.5 text-xs"
          />
        </div>

        <div className="flex flex-1 flex-col gap-1 p-3">
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <TitleLink
                entry={entry}
                lines={2}
                onFocus={onFocus}
                onKeyDown={watchOnSpace(() => actions.watch(item))}
                className="text-sm leading-snug"
              />
            </div>
            <ReviewRowMenu entry={entry} actions={actions} className="-mt-1 -mr-1.5 shrink-0" />
          </div>
          <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
            {seriesName ? <span className="min-w-0 truncate">{seriesName}</span> : null}
            {seriesName ? <span aria-hidden="true">·</span> : null}
            <span className="shrink-0 tabular-nums">v{item.versionNo}</span>
          </p>
          {posts.length > 0 ? (
            <p className="text-muted-foreground text-xs">
              <PostChannels posts={posts} channelById={channelById} />
            </p>
          ) : null}
          {/* Side by side, stacked when the card is narrow. */}
          <div className="mt-auto flex gap-1.5 pt-2 @max-[10.5rem]/card:flex-col">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => actions.approve(item)}
              aria-label={`Approve ${item.title}`}
              className="min-w-0 flex-1"
            >
              <CheckIcon aria-hidden="true" />
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => actions.requestChanges(item)}
              aria-label={`Request changes to ${item.title}`}
              className="min-w-0 flex-1"
            >
              <MessageSquareWarningIcon aria-hidden="true" />
              Changes
            </Button>
          </div>
        </div>
      </li>
    </ReviewContextMenu>
  );
}
