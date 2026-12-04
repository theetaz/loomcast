import {
  allowedActions,
  type ContentAction,
  type ContentItemDetail,
  type ItemAction,
} from "@loomcast/contracts";
import { useState } from "react";
import { toast } from "sonner";
import { useMe } from "@/features/auth/queries";
import { errorMessage } from "@/lib/api";
import { CONFIRM_DECISION_COPY, ConfirmDecisionDialog } from "./ConfirmDecisionDialog";
import { useChangesRequestedToast } from "./landing";
import { useArchive, useItemAction, useRestore, useReviewItem, useSubmitItem } from "./queries";
import { RequestChangesDialog, type RequestChangesTarget } from "./RequestChangesDialog";

export type Confirming = "reject" | "archive" | null;

/** What the production actions say when they start. */
const ACTION_TOASTS: Record<ContentAction, string> = {
  produce: "Production started",
  write_script: "Writing the script",
  storyboard: "Laying out the storyboard",
  voice: "Recording a new voice take",
  render: "Rendering the video",
  revise: "Revising the script",
};

/** A follow-up offered in a decision's toast, such as "Next video". */
export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ItemDecisionOptions {
  /**
   * Read when Approve is pressed, before the decision changes anything: the toast's follow-up
   * (the next video in review, or back to Review after the last one).
   */
  afterApprove?: () => ToastAction | null;
}

/**
 * Everything a user can do to the item, gated by the contracts' `allowedActions` for the item's
 * state and current version, with the request-changes dialog and the confirmations Reject and
 * Archive need. The header and the phone action bar share one instance.
 */
export function useItemDecisions(
  detail: ContentItemDetail,
  hasActiveJob: boolean,
  options: ItemDecisionOptions = {},
) {
  const me = useMe();
  const { item, currentVersion } = detail;
  const allowed = allowedActions(item.state, "user", me.role, currentVersion);
  const review = useReviewItem(item.id);
  const action = useItemAction(item.id);
  const archive = useArchive(item.id);
  const restore = useRestore(item.id);
  const submitItem = useSubmitItem(item.id);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [changesTarget, setChangesTarget] = useState<RequestChangesTarget | null>(null);
  const changesRequestedToast = useChangesRequestedToast();

  const can = (name: ItemAction) => allowed.includes(name);
  const busy =
    review.isPending ||
    action.isPending ||
    archive.isPending ||
    restore.isPending ||
    submitItem.isPending;

  const start = (name: ContentAction) => {
    if (!can(name) || hasActiveJob) return;
    action.mutate(name === "produce" ? { action: name, through: "review" } : { action: name }, {
      onSuccess: () => toast.success(ACTION_TOASTS[name], { description: item.title }),
      onError: (error) =>
        toast.error("Couldn't start it", {
          description: errorMessage(error, "Try again in a moment."),
        }),
    });
  };

  const submit = () => {
    if (!can("submit")) return;
    submitItem.mutate(currentVersion.id, {
      onSuccess: () => toast.success("Sent to review", { description: item.title }),
      onError: (error) =>
        toast.error("Couldn't send it to review", { description: errorMessage(error) }),
    });
  };

  const approve = () => {
    if (!can("approve")) return;
    const next = options.afterApprove?.() ?? null;
    review.mutate(
      { versionId: currentVersion.id, decision: "approve" },
      {
        onSuccess: () =>
          toast.success("Approved", {
            description: item.title,
            ...(next ? { action: { label: next.label, onClick: next.onClick } } : {}),
          }),
        onError: (error) =>
          toast.error("Couldn't approve it", { description: errorMessage(error) }),
      },
    );
  };

  /** Sends a request for changes; the dialog shows a failure, the toast a success. */
  const requestChanges = (comment: string, enqueueRevision: boolean, onDone: () => void) => {
    if (!can("request_changes")) return;
    review.mutate(
      {
        versionId: currentVersion.id,
        decision: "request_changes",
        comment,
        enqueueRevision,
      },
      {
        onSuccess: () => {
          onDone();
          changesRequestedToast(item);
        },
      },
    );
  };

  /** Opens the request-changes dialog; `atMs` is the stage player's time, for the chip. */
  const openRequestChanges = (atMs?: RequestChangesTarget["atMs"]) => {
    if (!can("request_changes")) return;
    review.reset();
    setChangesTarget({ item, atMs });
  };

  return {
    allowed,
    can,
    busy,
    hasActiveJob,
    start,
    submit,
    approve,
    requestChanges,
    openRequestChanges,
    confirmReject: () => {
      review.reset();
      setConfirming("reject");
    },
    confirmArchive: () => {
      archive.reset();
      setConfirming("archive");
    },
    restore: () =>
      restore.mutate(undefined, {
        onSuccess: () => toast.success("Restored as an idea", { description: item.title }),
        onError: (error) =>
          toast.error("Couldn't restore it", { description: errorMessage(error) }),
      }),
    dialogs: (
      <>
        <RequestChangesDialog
          target={changesTarget}
          pending={review.isPending}
          error={changesTarget ? review.error : null}
          onSubmit={(comment, enqueueRevision) =>
            requestChanges(comment, enqueueRevision, () => setChangesTarget(null))
          }
          onCancel={() => setChangesTarget(null)}
        />
        <ConfirmDecisionDialog
          target={confirming ? { kind: confirming, title: item.title } : null}
          pending={confirming === "archive" ? archive.isPending : review.isPending}
          error={
            confirming === "archive"
              ? archive.isError
                ? errorMessage(archive.error, CONFIRM_DECISION_COPY.archive.failed)
                : null
              : review.isError
                ? errorMessage(review.error, CONFIRM_DECISION_COPY.reject.failed)
                : null
          }
          onCancel={() => setConfirming(null)}
          onConfirm={() =>
            confirming === "archive"
              ? archive.mutate(undefined, {
                  onSuccess: () => {
                    setConfirming(null);
                    toast.success("Archived", { description: item.title });
                  },
                })
              : review.mutate(
                  { versionId: currentVersion.id, decision: "reject" },
                  {
                    onSuccess: () => {
                      setConfirming(null);
                      toast.success("Rejected", { description: item.title });
                    },
                  },
                )
          }
        />
      </>
    ),
  };
}

export type ItemDecisions = ReturnType<typeof useItemDecisions>;
