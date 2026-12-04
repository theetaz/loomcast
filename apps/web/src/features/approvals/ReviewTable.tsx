import type { ApprovalItem, Channel, Series } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@loomcast/ui/components/tooltip";
import { CheckIcon, MessageSquareWarningIcon } from "lucide-react";
import {
  ItemFacts,
  PostChannels,
  SlotCountdown,
  TitleLink,
  WatchThumbnail,
  watchOnSpace,
} from "./cells";
import { ReviewContextMenu, ReviewRowMenu } from "./ReviewItemMenu";
import type { ReviewActions } from "./review-actions";

export interface ReviewViewProps {
  items: readonly ApprovalItem[];
  now: number;
  seriesById: ReadonlyMap<string, Series>;
  channelById: ReadonlyMap<string, Channel>;
  actions: ReviewActions;
  /** A video's title link took focus: `j` and `k` move on from that video. */
  onRowFocus: (itemId: string) => void;
}

/**
 * One page of the videos waiting for a decision as a table: the video, its details, channels and
 * slot, and Approve, Request changes and the actions menu. Columns fold into the video's sub-line
 * as the table narrows. Each row also opens the actions menu on right-click. The list around it
 * (`ApprovalsInbox`) owns the page's data, its states and the paging.
 */
export function ReviewTable({
  items,
  now,
  seriesById,
  channelById,
  actions,
  onRowFocus,
}: ReviewViewProps) {
  return (
    <Table aria-label="Videos waiting for approval">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Video</TableHead>
          <TableHead className="max-lg:hidden">Details</TableHead>
          <TableHead className="max-xl:hidden">Channels</TableHead>
          <TableHead className="max-sm:hidden">Slot</TableHead>
          <TableHead className="text-right">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((entry) => (
          <ReviewRow
            key={entry.item.id}
            entry={entry}
            now={now}
            seriesName={
              entry.item.seriesId ? (seriesById.get(entry.item.seriesId)?.name ?? null) : null
            }
            channelById={channelById}
            actions={actions}
            onFocus={() => onRowFocus(entry.item.id)}
          />
        ))}
      </TableBody>
    </Table>
  );
}

function ReviewRow({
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

  return (
    <ReviewContextMenu entry={entry} actions={actions}>
      <TableRow
        data-item-id={item.id}
        aria-label={item.title}
        // Marked while its context menu is open.
        className="data-[state=open]:bg-muted/50"
      >
        {/* `max-w-0` with `w-full`: the column takes the rest and its text truncates. */}
        <TableCell className="w-full max-w-0 py-2">
          <div className="flex min-w-0 items-center gap-3">
            <WatchThumbnail entry={entry} onWatch={() => actions.watch(item)} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <TitleLink
                entry={entry}
                onFocus={onFocus}
                onKeyDown={watchOnSpace(() => actions.watch(item))}
              />
              <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground text-sm">
                {seriesName ? <span className="min-w-0 truncate">{seriesName}</span> : null}
                <span className="contents lg:hidden">
                  {seriesName ? <span aria-hidden="true">·</span> : null}
                  <ItemFacts item={item} />
                </span>
                {posts.length > 0 ? (
                  <span className="contents xl:hidden">
                    <span aria-hidden="true">·</span>
                    <PostChannels posts={posts} channelById={channelById} />
                  </span>
                ) : null}
                <span className="contents sm:hidden">
                  <span aria-hidden="true">·</span>
                  <SlotCountdown entry={entry} now={now} />
                </span>
              </span>
            </div>
          </div>
        </TableCell>
        <TableCell className="text-muted-foreground max-lg:hidden">
          <span className="flex items-center gap-x-1.5">
            <ItemFacts item={item} />
          </span>
        </TableCell>
        <TableCell className="max-xl:hidden">
          {posts.length > 0 ? (
            <PostChannels posts={posts} channelById={channelById} />
          ) : (
            <span className="text-muted-foreground text-sm">None</span>
          )}
        </TableCell>
        <TableCell className="max-sm:hidden">
          <SlotCountdown entry={entry} now={now} />
        </TableCell>
        <TableCell>
          <div className="flex items-center justify-end gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => actions.approve(item)}
              aria-label={`Approve ${item.title}`}
              className="max-sm:w-(--control-h-sm) max-sm:px-0"
            >
              <CheckIcon aria-hidden="true" />
              <span className="max-sm:hidden">Approve</span>
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Request changes to ${item.title}`}
                  onClick={() => actions.requestChanges(item)}
                  className="max-xl:w-(--control-h-sm) max-xl:px-0"
                >
                  <MessageSquareWarningIcon aria-hidden="true" />
                  <span className="max-xl:hidden">Request changes</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent className="xl:hidden">Request changes</TooltipContent>
            </Tooltip>
            <ReviewRowMenu entry={entry} actions={actions} />
          </div>
        </TableCell>
      </TableRow>
    </ReviewContextMenu>
  );
}
