import { STUDIO_LIMITS } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { Label } from "@loomcast/ui/components/label";
import { Textarea } from "@loomcast/ui/components/textarea";
import { type FormEvent, useId, useState } from "react";
import { errorMessage } from "@/lib/api";
import { useReviseSkillDraft } from "./queries";

/** What "Try again" asks of the author when a run failed, as an editable starting point. */
export const TRY_AGAIN_INSTRUCTION = "Draft the skill again from the same artifacts.";

export type ReviseMode = "changes" | "retry";

/**
 * "Ask for changes": the owner's words go to another author run, which edits the saved files.
 * "Try again" is the same, after a failed run, with a starting sentence filled in.
 */
export function ReviseDialog({
  draftId,
  mode,
  dirty,
  onClose,
}: {
  draftId: string;
  /** Null while closed. */
  mode: ReviseMode | null;
  /** Unsaved edits: the author reads the saved files, so they must be saved first. */
  dirty: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={mode !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-lg">
        {mode ? (
          <ReviseForm key={mode} draftId={draftId} mode={mode} dirty={dirty} onDone={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ReviseForm({
  draftId,
  mode,
  dirty,
  onDone,
}: {
  draftId: string;
  mode: ReviseMode;
  dirty: boolean;
  onDone: () => void;
}) {
  const id = useId();
  const revise = useReviseSkillDraft(draftId);
  const [text, setText] = useState(mode === "retry" ? TRY_AGAIN_INSTRUCTION : "");
  const [touched, setTouched] = useState(false);
  const empty = text.trim() === "";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (empty || dirty || revise.isPending) return;
    revise.mutate(text.trim(), { onSuccess: onDone });
  };
  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{mode === "retry" ? "Try again" : "Ask for changes"}</DialogTitle>
        <DialogDescription>
          The author edits the saved files as you ask, on a studio Mac. You review the result here
          before anything is published.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor={id}>What should change?</Label>
        <Textarea
          id={id}
          value={text}
          rows={5}
          maxLength={STUDIO_LIMITS.instruction}
          placeholder="Make the hook a question. Keep the ladder to five rungs."
          aria-invalid={touched && empty ? true : undefined}
          aria-describedby={`${id}-note`}
          onChange={(event) => setText(event.target.value)}
        />
        <p
          id={`${id}-note`}
          className={
            (touched && empty) || dirty
              ? "text-small text-destructive"
              : "text-small text-muted-foreground tabular-nums"
          }
        >
          {dirty
            ? "Save your edits first: the author works from the saved files."
            : touched && empty
              ? "Say what should change."
              : `${text.length} of ${STUDIO_LIMITS.instruction} characters`}
        </p>
      </div>
      {revise.isError ? (
        <p role="alert" className="text-small text-destructive">
          {errorMessage(revise.error, "Couldn't ask the author. Try again.")}
        </p>
      ) : null}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={dirty || revise.isPending}>
          <ButtonLabel labels={["Ask the author", "Asking…"]}>
            {revise.isPending ? "Asking…" : "Ask the author"}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
