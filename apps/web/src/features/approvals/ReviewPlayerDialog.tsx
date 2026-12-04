import type { ApprovalItem, Channel, Series } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRightIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MessageSquareWarningIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { ItemLink } from "@/features/content-item/ItemLink";
import { contentItemQueryOptions } from "@/features/content-item/queries";
import { RequestChangesForm } from "@/features/content-item/RequestChangesDialog";
import { isTextField } from "@/features/player/keys";
import { ReelPlayer, type ReelPlayerHandle } from "@/features/player/ReelPlayer";
import { FullTransportPlaceholder } from "@/features/player/Transport";
import { Poster } from "@/features/review-queue/Poster";
import { errorMessage } from "@/lib/api";
import { ItemFacts, PostChannels, SlotCountdown } from "./cells";
import { ReviewRowMenu } from "./ReviewItemMenu";
import type { ReviewActions } from "./review-actions";

export interface ReviewPlayerDialogProps {
  /** The page's videos, in order: the player steps through them. */
  items: readonly ApprovalItem[];
  /** The page has its rows (not a placeholder while the next page loads). */
  settled: boolean;
  /** The video in the address (`watch`). */
  watchId: string | undefined;
  now: number;
  seriesById: ReadonlyMap<string, Series>;
  channelById: ReadonlyMap<string, Channel>;
  actions: ReviewActions;
  /** Shows another video (replacing the address), or closes with null. */
  onWatch: (itemId: string | null, replace: boolean) => void;
  /** Closed: the list puts focus back on what opened it. */
  onCloseFocus: (itemId: string, index: number, event: Event) => void;
}

/**
 * Quick look: the video plays beside its details, and Approve, Request changes and the actions
 * menu decide it in place. `‹` `›` (and ← → outside the player and fields) step through the
 * page. A decision moves to the video now at the same place, as the rows move up, and closes once
 * the page is empty. A `watch` address whose video is not on the page is dropped.
 */
export function ReviewPlayerDialog({
  items,
  settled,
  watchId,
  now,
  seriesById,
  channelById,
  actions,
  onWatch,
  onCloseFocus,
}: ReviewPlayerDialogProps) {
  const index = watchId ? items.findIndex((entry) => entry.item.id === watchId) : -1;
  const current = index >= 0 ? items[index] : undefined;
  // The video last shown and its place, kept while the dialog closes or its video leaves the page.
  const shown = useRef<{ entry: ApprovalItem; index: number } | null>(null);
  if (current) shown.current = { entry: current, index };
  const entry = current ?? shown.current?.entry;

  useEffect(() => {
    if (!watchId || !settled || index >= 0) return;
    const last = shown.current;
    if (last && last.entry.item.id === watchId) {
      // The video left the page (decided here or elsewhere): the next one has moved up into its
      // place, else the one before; none left, close.
      const next = items[last.index] ?? items[last.index - 1];
      onWatch(next ? next.item.id : null, true);
    } else {
      onWatch(null, true);
    }
  }, [watchId, settled, index, items, onWatch]);

  const contentRef = useRef<HTMLDivElement>(null);
  const step = (direction: -1 | 1) => {
    const next = items[index + direction];
    if (next) onWatch(next.item.id, true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The player's own keys (← → seek) come first.
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTextField(event.target)) return;
    if (event.target instanceof Element && event.target.closest("[role=slider]")) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    }
  };

  return (
    <Dialog
      // Kept open while its video leaves the page and the next one moves up.
      open={current !== undefined || (watchId !== undefined && entry?.item.id === watchId)}
      onOpenChange={(open) => {
        if (!open) onWatch(null, true);
      }}
    >
      <DialogContent
        ref={contentRef}
        showCloseButton
        className="gap-0 overflow-hidden p-0 sm:max-w-3xl"
        onKeyDown={onKeyDown}
        onOpenAutoFocus={(event) => {
          // The player takes focus once it is there (see `QuickLook`).
          event.preventDefault();
          contentRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          const last = shown.current;
          if (last) onCloseFocus(last.entry.item.id, last.index, event);
        }}
      >
        <div className="flex h-12 items-center gap-1 border-divider border-b pr-12 pl-5">
          <p className="mr-auto text-muted-foreground text-small tabular-nums" aria-live="polite">
            {index >= 0 ? `${index + 1} of ${items.length}` : null}
          </p>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous video"
            aria-keyshortcuts="ArrowLeft"
            disabled={index <= 0}
            onClick={() => step(-1)}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next video"
            aria-keyshortcuts="ArrowRight"
            disabled={index < 0 || index >= items.length - 1}
            onClick={() => step(1)}
          >
            <ChevronRightIcon aria-hidden="true" />
          </Button>
        </div>
        {/* Scrolls only on a window too short for the player and the details. */}
        <ScrollArea viewportClassName="max-h-[calc(100dvh-2rem-3rem)]">
          {entry ? (
            <QuickLook
              key={entry.item.id}
              entry={entry}
              now={now}
              seriesName={
                entry.item.seriesId ? (seriesById.get(entry.item.seriesId)?.name ?? null) : null
              }
              channelById={channelById}
              actions={actions}
            />
          ) : null}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

function QuickLook({
  entry,
  now,
  seriesName,
  channelById,
  actions,
}: {
  entry: ApprovalItem;
  now: number;
  seriesName: string | null;
  channelById: ReadonlyMap<string, Channel>;
  actions: ReviewActions;
}) {
  const { item, posts } = entry;
  const detail = useQuery(contentItemQueryOptions(item.id));
  const renderId = detail.data?.currentVersion.renderAssetId ?? null;
  const posterId = detail.data?.currentVersion.posterAssetId ?? null;
  const notRendered = detail.data !== undefined && renderId === null;
  const playerRef = useRef<ReelPlayerHandle>(null);
  const [requesting, setRequesting] = useState(false);
  const [changesError, setChangesError] = useState<unknown>(null);
  const pending = actions.isPending(item.id);

  // Focus the player as soon as it is there, unless the user has moved focus on.
  useEffect(() => {
    if (!renderId) return;
    const active = document.activeElement;
    if (active === null || active === document.body || active.matches("[role=dialog]")) {
      playerRef.current?.focus();
    }
  }, [renderId]);

  return (
    <div className="flex flex-col md:flex-row">
      {/* The player is at most 58dvh tall on a phone, 78dvh up to 720px beside the details. */}
      <div className="flex shrink-0 justify-center bg-media/40 p-4 [--player-max-h:58dvh] md:p-5 md:[--player-max-h:min(78dvh,720px)]">
        {renderId ? (
          <ReelPlayer
            ref={playerRef}
            assetId={renderId}
            posterAssetId={posterId}
            title={item.title}
            controls="full"
            autoPlay
            className="w-full md:w-[calc(var(--player-max-h)*9/16)]"
          />
        ) : (
          // Laid out like the player (frame, then its controls), so the dialog keeps its size
          // when the video arrives and the player takes the poster's place.
          <div className="flex w-[min(100%,calc(var(--player-max-h)*9/16))] flex-col gap-2 md:w-[calc(var(--player-max-h)*9/16)]">
            <div className="relative">
              <Poster
                preview={item.preview}
                format={item.format}
                className="w-full rounded-xl"
                iconClassName="size-8"
              />
              {detail.isPending ? (
                <Skeleton aria-hidden="true" className="absolute inset-0 rounded-xl opacity-60" />
              ) : null}
              {notRendered ? (
                <p className="absolute inset-x-0 bottom-0 rounded-b-xl bg-black/60 px-3 py-2 text-center text-small text-white">
                  Not rendered yet
                </p>
              ) : null}
            </div>
            {detail.isPending ? <FullTransportPlaceholder /> : null}
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-4 p-5 md:w-80 md:shrink-0">
        <div className="flex flex-col gap-1">
          <DialogTitle className="break-words text-title">{item.title}</DialogTitle>
          <DialogDescription className="sr-only">Watch and decide</DialogDescription>
          <p className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-sm">
            {seriesName ? (
              <>
                <span className="min-w-0 truncate">{seriesName}</span>
                <span aria-hidden="true">·</span>
              </>
            ) : null}
            <ItemFacts item={item} />
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
            <SlotCountdown entry={entry} now={now} />
            {posts.length > 0 ? (
              <>
                <span aria-hidden="true" className="text-muted-foreground">
                  ·
                </span>
                <PostChannels posts={posts} channelById={channelById} />
              </>
            ) : null}
          </p>
        </div>

        {detail.isError ? (
          <p role="alert" className="flex items-center gap-1.5 text-destructive text-small">
            <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
            {errorMessage(detail.error, "Couldn't load the video.")}
            <button type="button" className="underline" onClick={() => void detail.refetch()}>
              Try again
            </button>
          </p>
        ) : null}

        {requesting ? (
          <RequestChangesForm
            target={{ item, atMs: () => playerRef.current?.currentMs() ?? 0 }}
            pending={pending}
            error={changesError}
            onCancel={() => setRequesting(false)}
            onSubmit={(comment, enqueueRevision) => {
              setChangesError(null);
              // On success the video leaves the page and the dialog moves on.
              actions.submitChanges(item, comment, enqueueRevision).catch(setChangesError);
            }}
          />
        ) : (
          <>
            <div className="flex gap-2 md:flex-col">
              <Button
                className="flex-1 md:flex-none"
                disabled={pending || notRendered}
                aria-describedby={notRendered ? `${item.id}-approve-hint` : undefined}
                onClick={() => actions.approve(item)}
              >
                <CheckIcon aria-hidden="true" />
                Approve
              </Button>
              <Button
                variant="outline"
                className="flex-1 md:flex-none"
                disabled={pending}
                onClick={() => {
                  setChangesError(null);
                  setRequesting(true);
                }}
              >
                <MessageSquareWarningIcon aria-hidden="true" />
                Request changes
              </Button>
            </div>
            {notRendered ? (
              <p id={`${item.id}-approve-hint`} className="text-muted-foreground text-small">
                Approving needs a rendered video.
              </p>
            ) : null}
            <div className="mt-auto flex items-center gap-2 pt-2">
              <ReviewRowMenu entry={entry} actions={actions} omit={["watch"]} />
              <ItemLink
                itemId={item.id}
                from={{ key: "review" }}
                className="ml-auto inline-flex items-center gap-1 rounded-sm text-small text-text-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                Open full page
                <ArrowRightIcon aria-hidden="true" className="size-3.5" />
              </ItemLink>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
