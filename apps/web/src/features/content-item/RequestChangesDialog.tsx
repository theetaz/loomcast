import { type ContentItem, REVIEW_COMMENT_MAX_LENGTH } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Checkbox } from "@loomcast/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { Label } from "@loomcast/ui/components/label";
import { Textarea } from "@loomcast/ui/components/textarea";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { CornerDownLeftIcon, MessageSquareWarningIcon, PlusIcon } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";
import { formatDuration } from "@/features/library/format";
import { progressItemQueryOptions } from "@/features/production/queries";
import { errorMessage, isApiError } from "@/lib/api";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The counter shows from this share of the limit. */
const COUNTER_FROM = 0.8;

/** The video a request for changes is about, and where its player was when the form opened. */
export interface RequestChangesTarget {
  item: Pick<ContentItem, "id" | "title" | "versionNo" | "workspaceId">;
  /** The player's time when the form opened from one; offers the timecode chip. */
  atMs?: number | (() => number);
}

export interface RequestChangesFormProps {
  target: RequestChangesTarget;
  /** The request is being sent: the form is locked and the button says so. */
  pending: boolean;
  /** The last attempt's error, or null. A 409 has its own words. */
  error: unknown;
  onSubmit: (comment: string, enqueueRevision: boolean) => void;
  onCancel: () => void;
  className?: string;
}

/** What the form says about a failed request. */
export function requestChangesErrorMessage(error: unknown): string {
  if (isApiError(error, 409)) {
    return "The video changed since you opened it. Close this and look at the latest version.";
  }
  return errorMessage(error, "Couldn't send the request. Try again.");
}

const readTime = (atMs: RequestChangesTarget["atMs"]) =>
  typeof atMs === "function" ? atMs() : (atMs ?? 0);

/** `[0:12] ` for a time in the video. */
const timecode = (ms: number) => `[${formatDuration(Math.max(0, ms))}] `;

/**
 * The request for changes: what should change (required; ⌘Enter sends), where the video goes, and
 * whether the studio agent should rewrite the script now. That box is on for a video made in
 * Loomcast and off for one a producer outside reports on, which revises it from its own files.
 * It waits, disabled, until the progress is known, so its default does not flip under the cursor.
 */
export function RequestChangesForm({
  target,
  pending,
  error,
  onSubmit,
  onCancel,
  className,
}: RequestChangesFormProps) {
  const { item, atMs } = target;
  const progress = useQuery(progressItemQueryOptions(item.id));
  const settled = !progress.isPending;
  const reported = progress.data ?? null;

  const [comment, setComment] = useState("");
  const [missing, setMissing] = useState(false);
  const [revise, setRevise] = useState<boolean | null>(null);
  // With a function the chip reads the time when the pointer or focus reaches it, and again on click.
  const [chipMs, setChipMs] = useState(() => readTime(atMs));
  const field = useRef<HTMLTextAreaElement>(null);
  const ids = {
    comment: useId(),
    error: useId(),
    counter: useId(),
    revise: useId(),
    reviseHelp: useId(),
    note: useId(),
  };

  const enqueueRevision = revise ?? reported === null;
  const showCounter = comment.length >= REVIEW_COMMENT_MAX_LENGTH * COUNTER_FROM;

  const submit = () => {
    if (pending) return;
    const text = comment.trim();
    if (!text) {
      setMissing(true);
      field.current?.focus();
      return;
    }
    setMissing(false);
    onSubmit(text, enqueueRevision);
  };

  const addTime = () => {
    const ms = readTime(atMs);
    setChipMs(ms);
    const input = field.current;
    const insert = timecode(ms);
    const start = input?.selectionStart ?? comment.length;
    const end = input?.selectionEnd ?? comment.length;
    const next = (comment.slice(0, start) + insert + comment.slice(end)).slice(
      0,
      REVIEW_COMMENT_MAX_LENGTH,
    );
    setComment(next);
    if (missing && next.trim()) setMissing(false);
    const caret = Math.min(start + insert.length, next.length);
    // After React writes the value, put the caret after the time.
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(caret, caret);
    });
  };

  const describedBy = [missing ? ids.error : null, showCounter ? ids.counter : null]
    .filter(Boolean)
    .join(" ");

  return (
    <form
      noValidate
      aria-label={`Request changes to ${item.title}`}
      className={cn("flex flex-col gap-4", className)}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={ids.comment}>What should change?</Label>
        <Textarea
          ref={field}
          id={ids.comment}
          value={comment}
          rows={4}
          autoFocus
          maxLength={REVIEW_COMMENT_MAX_LENGTH}
          readOnly={pending}
          placeholder="The hook runs long. Open on the falling toast."
          aria-invalid={missing || undefined}
          aria-describedby={describedBy || undefined}
          onChange={(event) => {
            setComment(event.target.value);
            if (missing && event.target.value.trim()) setMissing(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
          }}
        />
        {missing ? (
          <p id={ids.error} role="alert" className="text-small text-destructive">
            Say what should change.
          </p>
        ) : null}
        {atMs !== undefined || showCounter ? (
          <div className="flex items-center gap-2">
            {atMs !== undefined ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={pending}
                title="Add the player's time to the note"
                onPointerEnter={() => setChipMs(readTime(atMs))}
                onFocus={() => setChipMs(readTime(atMs))}
                onClick={addTime}
              >
                <PlusIcon aria-hidden="true" />
                Add {formatDuration(chipMs)}
              </Button>
            ) : null}
            {showCounter ? (
              <span
                id={ids.counter}
                className={cn(
                  "ml-auto text-small text-muted-foreground tnum",
                  comment.length >= REVIEW_COMMENT_MAX_LENGTH && "text-status-amber",
                )}
              >
                {comment.length.toLocaleString("en")} /{" "}
                {REVIEW_COMMENT_MAX_LENGTH.toLocaleString("en")}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div
        role="note"
        id={ids.note}
        className="flex gap-2.5 rounded-lg bg-secondary/60 p-3 text-small"
      >
        <CornerDownLeftIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <p className="text-text-2">
          {!settled ? (
            <>
              Goes back to <strong className="font-medium text-foreground">Script</strong>.
            </>
          ) : reported ? (
            <>
              Goes back to <strong className="font-medium text-foreground">Script</strong>. Made by{" "}
              {reported.source}. It shows under Script on the Production board with your note until{" "}
              {reported.source} reports again.
            </>
          ) : (
            <>
              Goes back to <strong className="font-medium text-foreground">Script</strong> in the
              Library.
            </>
          )}
        </p>
      </div>

      <div className="flex gap-2.5">
        <Checkbox
          id={ids.revise}
          checked={enqueueRevision}
          disabled={!settled || pending}
          aria-describedby={ids.reviseHelp}
          onCheckedChange={(checked) => setRevise(checked === true)}
          className="mt-0.5"
        />
        <div className="flex flex-col gap-0.5">
          <Label htmlFor={ids.revise} className="text-control">
            Also ask the studio agent to rewrite the script now
          </Label>
          <p id={ids.reviseHelp} className="text-small text-muted-foreground">
            It writes a new version from your note and brings it back to review.
          </p>
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-small text-destructive">
          {requestChangesErrorMessage(error)}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <span
          aria-hidden="true"
          className="mr-auto hidden text-small text-muted-foreground sm:inline"
        >
          {isMac ? "⌘Enter" : "Ctrl+Enter"}
        </span>
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={pending}
          aria-keyshortcuts={isMac ? "Meta+Enter" : "Control+Enter"}
        >
          <MessageSquareWarningIcon aria-hidden="true" />
          <ButtonLabel labels={["Request changes", "Sending…"]}>
            {pending ? "Sending…" : "Request changes"}
          </ButtonLabel>
        </Button>
      </div>
    </form>
  );
}

export interface RequestChangesDialogProps extends Omit<RequestChangesFormProps, "target"> {
  /** The video to ask about; the dialog is open while this is set. */
  target: RequestChangesTarget | null;
  /**
   * Where focus goes on close. By default it returns to what had focus when the dialog opened;
   * a caller whose trigger may be gone by then (a row that left the list) decides here.
   */
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * `RequestChangesForm` in a dialog, for every place that asks for changes outside the quick-look
 * player. It cannot be dismissed while the request is being sent. Focus returns to whatever
 * opened it.
 */
export function RequestChangesDialog({
  target,
  pending,
  onCancel,
  onCloseAutoFocus,
  ...props
}: RequestChangesDialogProps) {
  // Keep the last target while the dialog animates closed.
  const last = useRef(target);
  if (target !== null) last.current = target;
  const shown = target ?? last.current;
  // Opened without a Radix trigger, so the dialog cannot find its way back on its own: remember
  // what had focus when it opened (a row's button, a menu's trigger) and return there.
  const returnTo = useRef<HTMLElement | null>(null);
  const open = target !== null;
  if (open && returnTo.current === null && typeof document !== "undefined") {
    returnTo.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(open) => {
        if (!open && !pending) onCancel();
      }}
    >
      <DialogContent
        className="sm:max-w-lg"
        showCloseButton={!pending}
        onEscapeKeyDown={(event) => pending && event.preventDefault()}
        onPointerDownOutside={(event) => pending && event.preventDefault()}
        onInteractOutside={(event) => pending && event.preventDefault()}
        onCloseAutoFocus={(event) => {
          const element = returnTo.current;
          returnTo.current = null;
          if (onCloseAutoFocus) {
            onCloseAutoFocus(event);
          } else if (element?.isConnected) {
            event.preventDefault();
            element.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Request changes</DialogTitle>
          <DialogDescription>
            {shown ? `${shown.item.title} · v${shown.item.versionNo}` : null}
          </DialogDescription>
        </DialogHeader>
        {shown ? (
          <RequestChangesForm
            key={shown.item.id}
            target={shown}
            pending={pending}
            onCancel={onCancel}
            {...props}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
