import { WORKSPACE_DESCRIPTION_MAX_LENGTH, type Workspace } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Textarea } from "@loomcast/ui/components/textarea";
import { PencilIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api";
import { useUpdateWorkspace } from "./queries";

/**
 * The About card: the workspace description with an inline editor, and whatever the Overview
 * adds below it. ⌘Enter or Ctrl+Enter saves, Escape cancels, and
 * an empty description clears it.
 */
export function DescriptionEditor({
  workspace,
  className,
  children,
}: {
  workspace: Workspace;
  className?: string;
  /** More about the workspace, under the description. */
  children?: ReactNode;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const update = useUpdateWorkspace(workspace);

  const open = () => {
    update.reset();
    setValue(workspace.description ?? "");
    setEditing(true);
  };

  // Return focus to the control that opened the editor once it is back on screen.
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (editing || !restoreFocus.current) return;
    restoreFocus.current = false;
    editButtonRef.current?.focus();
  }, [editing]);

  const close = () => {
    restoreFocus.current = true;
    setEditing(false);
  };

  const save = (event?: FormEvent) => {
    event?.preventDefault();
    if (update.isPending) return;
    const next = value.trim();
    if (next === (workspace.description ?? "")) {
      close();
      return;
    }
    update.mutate(
      { description: next === "" ? null : next },
      {
        onSuccess: () => {
          toast.success(next === "" ? "Description cleared" : "Description saved");
          close();
        },
      },
    );
  };

  return (
    <SectionCard
      title="About"
      className={className}
      action={
        editing ? null : (
          <Button
            ref={editButtonRef}
            variant="ghost"
            size="sm"
            onClick={open}
            aria-label="Edit description"
          >
            <PencilIcon aria-hidden="true" />
            <span aria-hidden="true">Edit</span>
          </Button>
        )
      }
      contentClassName="flex flex-col gap-4"
    >
      {editing ? (
        <form noValidate onSubmit={save} className="flex flex-col gap-2">
          <label htmlFor={`${id}-input`} className="sr-only">
            Description
          </label>
          <Textarea
            id={`${id}-input`}
            autoFocus
            value={value}
            rows={3}
            maxLength={WORKSPACE_DESCRIPTION_MAX_LENGTH}
            placeholder="What the videos are about and who they are for"
            className="max-h-60"
            aria-describedby={`${id}-hint`}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                save();
              } else if (event.key === "Escape") {
                event.preventDefault();
                close();
              }
            }}
          />
          {update.isError ? (
            <p
              role="alert"
              className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
            >
              {errorMessage(update.error, "Couldn't save the description. Try again.")}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <p id={`${id}-hint`} className="mr-auto text-small text-muted-foreground tabular-nums">
              {value.length.toLocaleString("en")} /{" "}
              {WORKSPACE_DESCRIPTION_MAX_LENGTH.toLocaleString("en")}
              <span className="max-sm:hidden"> · ⌘Enter to save, Esc to cancel</span>
            </p>
            <Button type="button" variant="outline" onClick={close} disabled={update.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={update.isPending}>
              <ButtonLabel labels={["Save", "Saving…"]}>
                {update.isPending ? "Saving…" : "Save"}
              </ButtonLabel>
            </Button>
          </div>
        </form>
      ) : workspace.description ? (
        <p className="max-w-prose whitespace-pre-line break-words text-body text-text-2">
          {workspace.description}
        </p>
      ) : (
        <p className="text-body text-muted-foreground">
          No description yet. Say what the videos are about and who they are for.
        </p>
      )}
      {children}
    </SectionCard>
  );
}
