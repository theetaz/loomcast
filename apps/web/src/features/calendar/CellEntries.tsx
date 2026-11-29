import type { ScheduledPost } from "@loomcast/contracts";
import { useState } from "react";
import { useBoard } from "./board-context";
import { isPendingFocus } from "./focus-return";
import { type CalendarEntry, foldBlocks, groupEntries } from "./layout";
import { OpenSlot } from "./OpenSlot";
import { CardHead, PostChip } from "./PostChip";
import { longDayLabel } from "./time";

/**
 * The cards of one week cell. Posts of the same video at the same time share a card with a line
 * per channel; a busy cell shows its first cards and folds the rest behind "+n more".
 */
export function CellEntries({
  id,
  day,
  entries,
}: {
  /** The cell's id, which names the fold for assistive technology. */
  id: string;
  day: string;
  entries: CalendarEntry[] | undefined;
}) {
  const board = useBoard();
  const [open, setOpen] = useState(false);
  if (!entries) return null;
  const blocks = groupEntries(entries);
  const keep = (postId: string) =>
    board.drag?.post.id === postId || board.saving.has(postId) || isPendingFocus(postId);
  const { shown, hidden } = open ? { shown: blocks, hidden: 0 } : foldBlocks(blocks, keep);

  return (
    <>
      {shown.map((block) =>
        block.kind === "slot" ? (
          <OpenSlot key={block.key} slot={block.entry.slot} day={day} time={block.entry.time} />
        ) : (
          <PostCard key={block.key} posts={block.posts} day={day} time={block.time} />
        ),
      )}
      {hidden > 0 ? (
        <button
          type="button"
          data-fold={id}
          onClick={() => setOpen(true)}
          aria-label={`Show ${hidden} more on ${longDayLabel(day)}`}
          className="h-6 rounded-sm px-1.5 text-left text-muted-foreground text-xs tabular-nums outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          +{hidden} more
        </button>
      ) : null}
    </>
  );
}

/**
 * One video at one time. A single post is one chip; several posts (the same video on more than
 * one channel) share the poster and title, with a chip per channel under them.
 */
function PostCard({ posts, day, time }: { posts: ScheduledPost[]; day: string; time: string }) {
  const board = useBoard();
  const [first] = posts;
  if (!first) return null;
  if (posts.length === 1) return <PostChip post={first} day={day} time={time} />;
  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-md bg-card shadow-card">
      {/* The chips below name the video; this is a larger target for the pointer alone. */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => {
          if (!board.drag) board.onOpenPost(first);
        }}
        className="flex w-full min-w-0 cursor-pointer text-left outline-none transition-colors hover:bg-muted"
      >
        <CardHead post={first} time={time} />
      </button>
      <div className="flex flex-col p-1">
        {posts.map((post) => (
          <PostChip key={post.id} post={post} day={day} time={time} variant="row" />
        ))}
      </div>
    </div>
  );
}
