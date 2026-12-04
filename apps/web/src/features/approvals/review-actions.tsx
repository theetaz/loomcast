import type { ContentItem } from "@loomcast/contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@loomcast/ui/components/alert-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { RequestChangesDialog } from "@/features/content-item/RequestChangesDialog";
import { useArchiveItem } from "@/features/library/queries";
import { errorMessage } from "@/lib/api";
import { applyApprovalItem, decisionErrorMessage, useDecide } from "./queries";

/** Everything the Review page can do to a video, shared by the row, the card and the menus. */
export interface ReviewActions {
  /** Opens the quick-look player on the video. */
  watch(item: ContentItem): void;
  approve(item: ContentItem): void;
  /** Opens the request-changes dialog; `atMs` offers the player's time as a chip. */
  requestChanges(item: ContentItem, atMs?: number | (() => number)): void;
  /** Opens the confirmation, then rejects (which archives the video). */
  reject(item: ContentItem): void;
  /** Opens the confirmation, then archives. */
  archive(item: ContentItem): void;
  /** Sends a request for changes written in place (the quick-look player's form). */
  submitChanges(item: ContentItem, comment: string, enqueueRevision: boolean): Promise<void>;
  /** A decision on this video is being sent. */
  isPending(itemId: string): boolean;
  /** The request-changes dialog and the two confirmations, rendered once by the list. */
  dialogs: ReactNode;
}

export interface ReviewActionsOptions {
  /** Opens the quick-look player on a video. */
  onWatch?(itemId: string): void;
  /** A decision on `item` is being sent: the list remembers where its row was. */
  onDecide?(item: ContentItem): void;
  /** That decision failed, so the row stays. */
  onFailed?(item: ContentItem): void;
  /**
   * A dialog about `item` closed; `decided` when the video left the list. The list puts focus
   * where it belongs and calls `event.preventDefault()`, or leaves it to the dialog.
   */
  onDialogClosed?(item: ContentItem, decided: boolean, event: Event): void;
}

type Confirming = { kind: "reject" | "archive"; item: ContentItem } | null;

/**
 * The Review page's decisions in one place. Several videos can be decided at once: each has its
 * own pending flag. Approve runs at once (its toast comes from `useDecide`); Request changes
 * opens one dialog, Reject and Archive a confirmation. No key alone approves or rejects.
 */
export function useReviewActions(options: ReviewActionsOptions = {}): ReviewActions {
  const queryClient = useQueryClient();
  const decide = useDecide();
  const archiveItem = useArchiveItem();
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [changes, setChanges] = useState<{
    item: ContentItem;
    atMs?: number | (() => number);
  } | null>(null);
  const [changesError, setChangesError] = useState<unknown>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  // Whether the last dialog closed because its video was decided, and what had focus when it opened.
  const decided = useRef(false);
  const returnTo = useRef<HTMLElement | null>(null);
  const remember = () => {
    returnTo.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const run = useCallback(async (item: ContentItem, task: () => Promise<unknown>) => {
    setPending((current) => new Set(current).add(item.id));
    optionsRef.current.onDecide?.(item);
    try {
      await task();
      return true;
    } catch (error) {
      optionsRef.current.onFailed?.(item);
      throw error;
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
    }
  }, []);

  const isPending = useCallback((itemId: string) => pending.has(itemId), [pending]);

  const closeFocus = (item: ContentItem | undefined) => (event: Event) => {
    if (!item) return;
    const left = decided.current;
    const back = returnTo.current;
    decided.current = false;
    returnTo.current = null;
    // Cancelled: back to the button that opened it. A menu's item is gone by now; the list knows
    // where its row is.
    if (!left && back?.isConnected && !back.closest("[role=menu]")) {
      event.preventDefault();
      back.focus();
      return;
    }
    optionsRef.current.onDialogClosed?.(item, left, event);
  };

  // The dialogs keep their last video while they animate closed.
  const lastChanges = useRef<ContentItem | undefined>(undefined);
  if (changes) lastChanges.current = changes.item;
  const lastConfirming = useRef<Confirming>(null);
  if (confirming) lastConfirming.current = confirming;
  const shownConfirm = confirming ?? lastConfirming.current;
  const confirmPending = shownConfirm ? pending.has(shownConfirm.item.id) : false;
  const changesPending = changes ? pending.has(changes.item.id) : false;

  const confirm = () => {
    if (!confirming || confirmPending) return;
    const { kind, item } = confirming;
    setConfirmError(null);
    const task =
      kind === "reject"
        ? () => decide.mutateAsync({ item, decision: "reject" })
        : async () => {
            const archived = await archiveItem.mutateAsync(item);
            applyApprovalItem(queryClient, archived);
            toast.success("Archived", { description: item.title });
          };
    run(item, task).then(
      () => {
        decided.current = true;
        setConfirming(null);
      },
      (error: unknown) =>
        setConfirmError(
          kind === "reject"
            ? decisionErrorMessage(error)
            : errorMessage(error, "Couldn't archive it. Try again."),
        ),
    );
  };

  const submitChanges = useCallback(
    async (item: ContentItem, comment: string, enqueueRevision: boolean) => {
      await run(item, () =>
        decide.mutateAsync({ item, decision: "request_changes", comment, enqueueRevision }),
      );
    },
    [decide, run],
  );

  const dialogs = (
    <>
      <RequestChangesDialog
        target={changes ? { item: changes.item, atMs: changes.atMs } : null}
        pending={changesPending}
        error={changesError}
        onCancel={() => setChanges(null)}
        onCloseAutoFocus={closeFocus(lastChanges.current)}
        onSubmit={(comment, enqueueRevision) => {
          if (!changes) return;
          const { item } = changes;
          setChangesError(null);
          submitChanges(item, comment, enqueueRevision).then(
            () => {
              decided.current = true;
              setChanges(null);
            },
            (error: unknown) => setChangesError(error),
          );
        }}
      />
      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !confirmPending) setConfirming(null);
        }}
      >
        <AlertDialogContent onCloseAutoFocus={closeFocus(shownConfirm?.item)}>
          <AlertDialogHeader>
            <AlertDialogTitle className="min-w-0 break-words">
              {shownConfirm
                ? `${shownConfirm.kind === "reject" ? "Reject" : "Archive"} ${shownConfirm.item.title}?`
                : null}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {shownConfirm?.kind === "archive"
                ? "It leaves the pipeline and is hidden from Videos. You can restore it later as an idea."
                : "It's archived and leaves the pipeline. You can restore it later as an idea."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirmError ? (
            <p
              role="alert"
              className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
            >
              {confirmError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={confirmPending}
              onClick={(event) => {
                // Stay open until the request settles.
                event.preventDefault();
                confirm();
              }}
            >
              {shownConfirm?.kind === "archive"
                ? confirmPending
                  ? "Archiving…"
                  : "Archive"
                : confirmPending
                  ? "Rejecting…"
                  : "Reject"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  const approve = useCallback(
    (item: ContentItem) => {
      if (pending.has(item.id)) return;
      // A failure toasts from `useDecide`.
      run(item, () => decide.mutateAsync({ item, decision: "approve" })).catch(() => {});
    },
    [decide, pending, run],
  );

  const actions = useMemo(
    () => ({
      watch: (item: ContentItem) => optionsRef.current.onWatch?.(item.id),
      approve,
      submitChanges,
      requestChanges: (item: ContentItem, atMs?: number | (() => number)) => {
        remember();
        setChangesError(null);
        setChanges({ item, atMs });
      },
      reject: (item: ContentItem) => {
        remember();
        setConfirmError(null);
        setConfirming({ kind: "reject", item });
      },
      archive: (item: ContentItem) => {
        remember();
        setConfirmError(null);
        setConfirming({ kind: "archive", item });
      },
      isPending,
    }),
    [approve, isPending, submitChanges],
  );

  return { ...actions, dialogs };
}
