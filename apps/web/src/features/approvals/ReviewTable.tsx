import {
  type ApprovalItem,
  type Channel,
  REVIEW_COMMENT_MAX_LENGTH,
  type Series,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Textarea } from "@loomcast/ui/components/textarea";
import { CheckIcon, MessageSquareWarningIcon } from "lucide-react";
import { useId, useState } from "react";
import { formatDuration } from "@/features/library/format";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { Poster } from "@/features/review-queue/Poster";
import { PostChannels, SlotCountdown, TitleLink } from "./cells";
import { type Decision, useDecide } from "./queries";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * One page of the videos waiting for a decision, a row each, approved or sent back from the row.
 * The list around it (`ApprovalsInbox`) owns the page's data, its states and the paging.
 */
export function ReviewTable({
  items,
  now,
  seriesById,
  channelById,
  onRowFocus,
}: {
  items: readonly ApprovalItem[];
  now: number;
  seriesById: ReadonlyMap<string, Series>;
  channelById: ReadonlyMap<string, Channel>;
  /** A row's title link took focus: `j` and `k` move on from that video. */
  onRowFocus: (itemId: string) => void;
}) {
  return (
    <ol aria-label="Videos waiting for approval">
      {items.map((entry) => (
        <ReviewRow
          key={entry.item.id}
          entry={entry}
          now={now}
          seriesName={
            entry.item.seriesId ? (seriesById.get(entry.item.seriesId)?.name ?? null) : null
          }
          channelById={channelById}
          onFocus={() => onRowFocus(entry.item.id)}
        />
      ))}
    </ol>
  );
}

function ReviewRow({
  entry,
  now,
  seriesName,
  channelById,
  onFocus,
}: {
  entry: ApprovalItem;
  now: number;
  seriesName: string | null;
  channelById: ReadonlyMap<string, Channel>;
  onFocus: () => void;
}) {
  const { item, posts } = entry;
  // One mutation per row, so decisions on several rows run side by side.
  const decide = useDecide();
  const busy = decide.isPending;
  const ids = { comment: useId(), revise: useId(), error: useId() };
  const [requesting, setRequesting] = useState(false);
  const [comment, setComment] = useState("");
  const [revise, setRevise] = useState(true);
  const [missing, setMissing] = useState(false);
  const context = seriesName ?? "";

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
          <TitleLink entry={entry} onFocus={onFocus} />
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
        <SlotCountdown entry={entry} now={now} className="max-sm:basis-full max-sm:pl-14" />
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
