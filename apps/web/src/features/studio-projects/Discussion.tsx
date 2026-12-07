import {
  PROGRESS_STEP_LABELS,
  type ProgressStepKey,
  STUDIO_LIMITS,
  type StudioComment,
  type StudioProjectDetail,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Textarea } from "@loomcast/ui/components/textarea";
import { cn } from "@loomcast/ui/lib/cn";
import { CheckIcon, RotateCcwIcon, XIcon } from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { RelativeTime } from "@/components/RelativeTime";
import { errorMessage } from "@/lib/api";
import { initials } from "@/lib/format";
import { buildActivity } from "./activity";
import { plural } from "./format";
import { noteTitle } from "./NotesCard";
import { useCreateComment, useResolveComment } from "./queries";
import { runLabel } from "./run-words";
import { type StudioTargetRef, useProjectSelection } from "./selection";

/** Activity lines shown before "Show earlier". */
export const ACTIVITY_PAGE = 30;

/** What a comment target is called on its chip, such as "Transcript"; null for the project. */
export function targetLabel(detail: StudioProjectDetail, target: StudioTargetRef): string | null {
  switch (target.type) {
    case "project":
      return null;
    case "stage":
      return PROGRESS_STEP_LABELS[target.id as ProgressStepKey] ?? "a stage";
    case "run": {
      const run = detail.runs.find((entry) => entry.id === target.id);
      return run ? runLabel(run) : "a run";
    }
    case "artifact":
      return detail.artifacts.find((entry) => entry.id === target.id)?.title ?? "an output";
    case "note": {
      const note = detail.notes.find((entry) => entry.id === target.id);
      return note ? noteTitle(note) : "a note";
    }
    case "source":
      return detail.sources.find((entry) => entry.id === target.id)?.title ?? "a source";
  }
}

const TARGET_SELECTORS: Partial<Record<StudioTargetRef["type"], string>> = {
  run: "data-run-id",
  note: "data-note-id",
  source: "data-source-id",
};

/**
 * The project's discussion in one card: comments first (oldest first, resolved ones folded
 * away), then the activity feed (newest first), scrolling inside the card when the card has a
 * height (the side column). The composer sticks to the bottom of the card, so it stays on screen
 * wherever the page is scrolled, and comments on the current selection.
 * `focusRequest` focuses it each time it changes (the `c` shortcut).
 */
export function Discussion({
  detail,
  readOnly,
  composerRef,
  focusRequest,
  visible,
  headerAction,
}: {
  detail: StudioProjectDetail;
  readOnly: boolean;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  focusRequest: number;
  /** False while the card is hidden (another tab is open under `lg`); focus waits for it. */
  visible: boolean;
  /** Beside the title, such as the Discussion | Chat switch. */
  headerAction?: ReactNode;
}) {
  const headingId = useId();
  const selection = useProjectSelection();
  const resolve = useResolveComment();
  const [showResolved, setShowResolved] = useState(false);
  const [activityShown, setActivityShown] = useState(ACTIVITY_PAGE);
  const open = detail.comments.filter((comment) => comment.resolvedAt === null);
  const resolved = detail.comments.filter((comment) => comment.resolvedAt !== null);
  const activity = useMemo(() => buildActivity(detail), [detail]);

  const focused = useRef(0);
  useEffect(() => {
    if (!visible || focusRequest === focused.current) return;
    focused.current = focusRequest;
    composerRef.current?.focus();
  }, [focusRequest, visible, composerRef]);

  const selectTarget = (target: StudioTargetRef) => {
    if (target.type === "run" && target.id) {
      selection.selectRun(target.id);
    } else if (target.type === "artifact") {
      const artifact = detail.artifacts.find((entry) => entry.id === target.id);
      if (artifact?.runId) selection.selectArtifact(artifact);
      else selection.setTarget(target);
    } else {
      selection.setTarget(target.type === "project" ? null : target);
    }
    const attribute = TARGET_SELECTORS[target.type];
    if (attribute && target.id) {
      document
        .querySelector(`[${attribute}="${CSS.escape(target.id)}"]`)
        ?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    }
  };

  const renderComment = (comment: StudioComment) => (
    <CommentItem
      key={comment.id}
      comment={comment}
      label={targetLabel(detail, comment.target)}
      readOnly={readOnly}
      pending={resolve.isPending && resolve.variables?.id === comment.id}
      onSelectTarget={() => selectTarget(comment.target)}
      onResolve={(action) =>
        resolve.mutate(
          { id: comment.id, action },
          { onError: (error) => toast.error(errorMessage(error)) },
        )
      }
    />
  );

  return (
    <section
      aria-labelledby={headingId}
      data-slot="discussion"
      className="flex h-full min-h-0 min-w-0 flex-col rounded-xl bg-card text-card-foreground shadow-card"
    >
      <div className="flex min-h-(--control-h-sm) items-center gap-2.5 px-(--card-pad) pt-(--card-pad) pb-2">
        <h2 id={headingId} className="text-heading text-foreground">
          Discussion
        </h2>
        <span className="text-muted-foreground text-sm tabular-nums">
          {open.length > 0
            ? plural(open.length, "open comment", "open comments")
            : "No open comments"}
        </span>
        {headerAction ? <div className="ml-auto shrink-0">{headerAction}</div> : null}
      </div>

      <ScrollArea className="min-h-0 flex-1" viewportClassName="[&>div]:min-h-full">
        <div className="flex flex-col gap-3 px-(--card-pad) pb-3">
          {open.length === 0 && resolved.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Comment on the project, or select a run, an output or a note to comment on it.
            </p>
          ) : null}
          {open.length > 0 ? (
            <ol aria-label="Comments" className="flex flex-col divide-y divide-divider">
              {open.map(renderComment)}
            </ol>
          ) : null}
          {resolved.length > 0 ? (
            <div className="flex flex-col gap-1">
              <Button
                variant="ghost"
                size="xs"
                className="self-start tabular-nums"
                aria-expanded={showResolved}
                onClick={() => setShowResolved((shown) => !shown)}
              >
                {`${resolved.length} resolved`}
              </Button>
              {showResolved ? (
                <ol
                  aria-label="Resolved comments"
                  className="flex flex-col divide-y divide-divider opacity-80"
                >
                  {resolved.map(renderComment)}
                </ol>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-2 border-divider border-t pt-3">
            <h3 className="text-small text-muted-foreground">Activity</h3>
            <ol aria-label="Activity" className="flex flex-col gap-2.5">
              {activity.slice(0, activityShown).map((entry) => (
                <li key={entry.id} className="flex gap-2 text-small">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-1.5 shrink-0 rounded-full bg-border"
                  />
                  <span className="min-w-0">
                    <span className="text-text-2">{entry.text}</span>
                    <span className="block text-muted-foreground">
                      <RelativeTime value={entry.at} format="relative" />
                      {entry.by ? ` · ${entry.by}` : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
            {activity.length > activityShown ? (
              <Button
                variant="ghost"
                size="xs"
                className="self-start"
                onClick={() => setActivityShown((shown) => shown + ACTIVITY_PAGE)}
              >
                Show earlier
              </Button>
            ) : null}
          </div>
        </div>
      </ScrollArea>

      {readOnly ? null : <Composer detail={detail} composerRef={composerRef} />}
    </section>
  );
}

function CommentItem({
  comment,
  label,
  readOnly,
  pending,
  onSelectTarget,
  onResolve,
}: {
  comment: StudioComment;
  label: string | null;
  readOnly: boolean;
  pending: boolean;
  onSelectTarget: () => void;
  onResolve: (action: "resolve" | "reopen") => void;
}) {
  const agent = comment.author.kind !== "user";
  const isResolved = comment.resolvedAt !== null;
  return (
    <li className="flex flex-col gap-1 py-2.5">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-small">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full font-semibold text-2xs",
            agent ? "bg-status-amber/20 text-status-amber" : "bg-secondary text-text-2",
          )}
        >
          {initials(comment.author.label)}
        </span>
        <span className="font-medium text-foreground">{comment.author.label}</span>
        {label ? (
          <button
            type="button"
            onClick={onSelectTarget}
            className="rounded-sm text-muted-foreground underline decoration-border underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {`on ${label}`}
          </button>
        ) : null}
        <RelativeTime value={comment.createdAt} className="ml-auto text-muted-foreground" />
      </div>
      <p className="whitespace-pre-wrap break-words pl-6.5 text-body text-text-2">{comment.body}</p>
      {readOnly ? null : (
        <Button
          variant="ghost"
          size="xs"
          className="self-start ml-5"
          disabled={pending}
          onClick={() => onResolve(isResolved ? "reopen" : "resolve")}
        >
          {isResolved ? <RotateCcwIcon aria-hidden="true" /> : <CheckIcon aria-hidden="true" />}
          {isResolved ? "Reopen" : "Resolve"}
        </Button>
      )}
    </li>
  );
}

function Composer({
  detail,
  composerRef,
}: {
  detail: StudioProjectDetail;
  composerRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const id = useId();
  const selection = useProjectSelection();
  const create = useCreateComment(detail.project.id);
  const [body, setBody] = useState("");
  const target = selection.target;
  const label = target ? targetLabel(detail, target) : null;

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    const text = body.trim();
    if (!text || create.isPending) return;
    create.mutate(
      { target: target ?? { type: "project", id: null }, body: text },
      // A comment that failed to send stays in the box.
      { onSuccess: () => setBody("") },
    );
  };

  return (
    <form
      noValidate
      onSubmit={send}
      aria-label="Write a comment"
      className="sticky bottom-0 flex flex-col gap-2 rounded-b-xl border-divider border-t bg-card px-(--card-pad) py-3"
    >
      <div className="flex min-h-6 items-center gap-2">
        {label ? (
          <span className="inline-flex h-6 min-w-0 items-center gap-1 rounded-md bg-secondary pr-1 pl-2 text-small text-text-2">
            <span className="truncate">{`on ${label}`}</span>
            <button
              type="button"
              aria-label={`Comment on the project instead of ${label}`}
              onClick={() => selection.setTarget(null)}
              className="rounded-sm p-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <XIcon aria-hidden="true" className="size-3" />
            </button>
          </span>
        ) : (
          <span className="text-small text-muted-foreground">On the project</span>
        )}
      </div>
      <label htmlFor={`${id}-body`} className="sr-only">
        Comment
      </label>
      <Textarea
        ref={composerRef}
        id={`${id}-body`}
        value={body}
        rows={2}
        maxLength={STUDIO_LIMITS.comment}
        placeholder="Write a comment…"
        aria-describedby={`${id}-hint`}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            send();
          }
        }}
      />
      <div className="flex items-center gap-2">
        <span
          id={`${id}-hint`}
          role={create.isError ? "alert" : undefined}
          className={cn(
            "text-small",
            create.isError ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {create.isError ? `Not sent. ${errorMessage(create.error)}` : "⌘Enter to send"}
        </span>
        <Button
          type="submit"
          size="sm"
          className="ml-auto"
          disabled={!body.trim() || create.isPending}
        >
          <ButtonLabel labels={["Send", "Sending…"]}>
            {create.isPending ? "Sending…" : "Send"}
          </ButtonLabel>
        </Button>
      </div>
    </form>
  );
}

/** The comments on one stage, in the stage view: each with Resolve. */
export function StageComments({
  detail,
  comments,
  readOnly,
}: {
  detail: StudioProjectDetail;
  comments: readonly StudioComment[];
  readOnly: boolean;
}) {
  const resolve = useResolveComment();
  const open = comments.filter((comment) => comment.resolvedAt === null).length;
  return (
    <SectionCard
      title="Comments"
      note={open > 0 ? plural(open, "open comment", "open comments") : "All resolved"}
      data-slot="stage-comments"
    >
      <ol aria-label="Comments on the stage" className="flex flex-col divide-y divide-divider">
        {comments.map((comment) => (
          <CommentItem
            key={comment.id}
            comment={comment}
            label={null}
            readOnly={readOnly || detail.project.status === "archived"}
            pending={resolve.isPending && resolve.variables?.id === comment.id}
            onSelectTarget={() => {}}
            onResolve={(action) =>
              resolve.mutate(
                { id: comment.id, action },
                { onError: (error) => toast.error(errorMessage(error)) },
              )
            }
          />
        ))}
      </ol>
    </SectionCard>
  );
}
