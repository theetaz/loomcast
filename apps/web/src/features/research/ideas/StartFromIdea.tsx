import type { ResearchIdea } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { Input } from "@loomcast/ui/components/input";
import { Label } from "@loomcast/ui/components/label";
import { Textarea } from "@loomcast/ui/components/textarea";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUpRightIcon, ClapperboardIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { studioKeys } from "@/features/studio-projects/queries";
import { errorMessage } from "@/lib/api";
import { useIdeaToProject } from "./queries";

const TITLE_MAX = 200;
const BRIEF_MAX = 4_000;

/** The brief a project from an idea starts with: the angle and why it is a good bet now. */
export function ideaBrief(idea: ResearchIdea): string {
  return [idea.angle, `Why now: ${idea.reasons.map((reason) => reason.label).join("; ")}.`]
    .join("\n\n")
    .slice(0, BRIEF_MAX);
}

/**
 * "Start a Studio project": a dialog with the idea's title and brief to adjust, then the project
 * with the idea's posts as link sources and an "Idea evidence" document. An idea already in Studio
 * opens its project instead.
 */
export function StartFromIdeaButton({
  idea,
  workspaceSlug,
}: {
  idea: ResearchIdea;
  workspaceSlug: string;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  if (idea.status === "made" && idea.studioProjectId !== null) {
    const projectId = idea.studioProjectId;
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() =>
          void navigate({
            to: "/w/$workspace/studio/projects/$projectId",
            params: { workspace: workspaceSlug, projectId },
          })
        }
      >
        <ArrowUpRightIcon aria-hidden="true" />
        Open project
      </Button>
    );
  }
  return (
    <>
      <Button
        size="sm"
        disabled={idea.status === "dismissed"}
        onClick={() => {
          setFormKey((key) => key + 1);
          setOpen(true);
        }}
      >
        <ClapperboardIcon aria-hidden="true" />
        Start a Studio project
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-120">
          <StartForm
            key={formKey}
            idea={idea}
            workspaceSlug={workspaceSlug}
            onDone={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function StartForm({
  idea,
  workspaceSlug,
  onDone,
}: {
  idea: ResearchIdea;
  workspaceSlug: string;
  onDone: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(idea.title.slice(0, TITLE_MAX));
  const [brief, setBrief] = useState(() => ideaBrief(idea));
  const start = useIdeaToProject();
  const posts = idea.evidence.filter((item) => item.kind === "post").length;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (start.isPending || start.isSuccess || title.trim() === "") return;
    start.mutate(
      { idea, title: title.trim(), brief: brief.trim() },
      {
        onSuccess: ({ project, reused }) => {
          void queryClient.invalidateQueries({ queryKey: studioKeys.pages(project.workspaceId) });
          toast.success(reused ? "Opening the project you started" : "Project started");
          onDone();
          void navigate({
            to: "/w/$workspace/studio/projects/$projectId",
            params: { workspace: workspaceSlug, projectId: project.id },
          });
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't start the project.")),
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Start a Studio project</DialogTitle>
        <DialogDescription>
          {posts > 0
            ? `The idea becomes the brief, its ${posts} ${posts === 1 ? "post becomes a source" : "posts become sources"}, and every piece of evidence is saved as an "Idea evidence" document.`
            : `The idea becomes the brief and its threads are saved as an "Idea evidence" document.`}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-title`}>Title</Label>
        <Input
          id={`${id}-title`}
          value={title}
          maxLength={TITLE_MAX}
          required
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-brief`}>Brief</Label>
        <Textarea
          id={`${id}-brief`}
          value={brief}
          maxLength={BRIEF_MAX}
          rows={5}
          onChange={(event) => setBrief(event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={start.isPending || start.isSuccess || title.trim() === ""}>
          {start.isPending ? "Starting…" : "Start the project"}
        </Button>
      </DialogFooter>
    </form>
  );
}
