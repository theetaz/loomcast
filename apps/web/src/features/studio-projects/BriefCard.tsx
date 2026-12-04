import { STUDIO_LIMITS, type StudioProject } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Textarea } from "@loomcast/ui/components/textarea";
import { PencilIcon } from "lucide-react";
import { useId, useState } from "react";
import { Markdown } from "@/features/conversation/Markdown";
import { errorMessage } from "@/lib/api";
import { useUpdateProject } from "./queries";

/** The base idea as markdown, edited in place. */
export function BriefCard({ project, readOnly }: { project: StudioProject; readOnly: boolean }) {
  const id = useId();
  const update = useUpdateProject(project.id);
  const [draft, setDraft] = useState<string | null>(null);
  const editing = draft !== null;

  const save = () => {
    if (draft === null) return;
    const brief = draft.trim();
    if (brief === (project.brief ?? "")) {
      setDraft(null);
      return;
    }
    update.mutate({ brief: brief || null }, { onSuccess: () => setDraft(null) });
  };

  return (
    <SectionCard
      title="Brief"
      action={
        readOnly || editing ? null : (
          <Button variant="ghost" size="sm" onClick={() => setDraft(project.brief ?? "")}>
            <PencilIcon aria-hidden="true" />
            Edit
          </Button>
        )
      }
    >
      {editing ? (
        <div className="grid gap-2">
          <label htmlFor={`${id}-brief`} className="sr-only">
            Brief
          </label>
          <Textarea
            id={`${id}-brief`}
            value={draft}
            rows={5}
            autoFocus
            maxLength={STUDIO_LIMITS.brief}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                event.preventDefault();
                save();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setDraft(null);
              }
            }}
          />
          <div className="flex items-center justify-end gap-2">
            {update.isError ? (
              <span role="alert" className="mr-auto text-small text-destructive">
                Not saved. {errorMessage(update.error)}
              </span>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={save} disabled={update.isPending}>
              <ButtonLabel labels={["Save", "Saving…"]}>
                {update.isPending ? "Saving…" : "Save"}
              </ButtonLabel>
            </Button>
          </div>
        </div>
      ) : project.brief ? (
        <Markdown text={project.brief} />
      ) : (
        <p className="text-muted-foreground text-sm">No base idea written yet.</p>
      )}
    </SectionCard>
  );
}
