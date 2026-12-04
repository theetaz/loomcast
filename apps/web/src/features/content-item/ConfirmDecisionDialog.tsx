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
import { useRef } from "react";

/** The decisions that take a video out of the pipeline and so ask first. */
export type ConfirmedDecision = "reject" | "archive";

/** What each confirmation says; the video page, the Review page and the Library share it. */
export const CONFIRM_DECISION_COPY: Record<
  ConfirmedDecision,
  { verb: string; pending: string; description: string; failed: string }
> = {
  reject: {
    verb: "Reject",
    pending: "Rejecting…",
    description: "It's archived and leaves the pipeline. You can restore it later as an idea.",
    failed: "Couldn't reject it. Try again.",
  },
  archive: {
    verb: "Archive",
    pending: "Archiving…",
    description:
      "It leaves the pipeline and is hidden from the Library. You can restore it later as an idea.",
    failed: "Couldn't archive it. Try again.",
  },
};

/** The video a confirmation is about. */
export interface ConfirmDecisionTarget {
  kind: ConfirmedDecision;
  title: string;
}

/**
 * "Reject {title}?" or "Archive {title}?", open while `target` is set. It stays open, and cannot
 * be dismissed, until the request settles; the caller clears `target` on success. While it
 * animates closed it keeps showing the last video's words.
 */
export function ConfirmDecisionDialog({
  target,
  pending,
  error,
  onConfirm,
  onCancel,
  onCloseAutoFocus,
}: {
  target: ConfirmDecisionTarget | null;
  pending: boolean;
  /** Shown above the buttons, or null. */
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  /** Where focus goes on close; by default Radix returns it to the dialog's trigger, if any. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const last = useRef(target);
  if (target !== null) last.current = target;
  const shown = target ?? last.current;
  const copy = shown ? CONFIRM_DECISION_COPY[shown.kind] : null;

  return (
    <AlertDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onCancel();
      }}
    >
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle className="min-w-0 break-words">
            {shown && copy ? `${copy.verb} ${shown.title}?` : null}
          </AlertDialogTitle>
          <AlertDialogDescription>{copy?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
          >
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(event) => {
              // Stay open until the request settles.
              event.preventDefault();
              onConfirm();
            }}
          >
            {pending ? copy?.pending : copy?.verb}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
