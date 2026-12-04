import type { ResearchPostDetail } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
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
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ClapperboardIcon } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { studioKeys } from "@/features/studio-projects/queries";
import { api, errorMessage } from "@/lib/api";
import { handleText, POST_KIND_LABELS } from "../posts/format";

/** Most characters of a title and a brief the API takes. */
const TITLE_MAX = 200;
const BRIEF_MAX = 4_000;

/** "Video in the style of @mildly.elsewhere": the post's format, then its page. */
export function projectTitleFor(detail: ResearchPostDetail): string {
  const { post, page } = detail;
  const format = post.format?.trim() || (post.kind ? POST_KIND_LABELS[post.kind] : "Post");
  return `${format} in the style of ${handleText(page.handle, page.platform)}`.slice(0, TITLE_MAX);
}

/** The brief to start from: the extraction's summary, when there is one. */
export function projectBriefFor(detail: ResearchPostDetail): string {
  return (detail.intel?.summary ?? "").slice(0, BRIEF_MAX);
}

/**
 * "Start a project from this post": a Studio project with the post as its link source and, when
 * the post has a breakdown, that breakdown and the keyframes as its first outputs, so a script
 * can be written at once. The title and brief start filled in. One request id per opening, so a
 * second press answers the same project.
 */
export function StartProjectButton({
  detail,
  workspaceParam,
}: {
  detail: ResearchPostDetail;
  workspaceParam: string;
}) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  return (
    <>
      <Button
        variant={detail.intel ? "default" : "outline"}
        onClick={() => {
          setFormKey((key) => key + 1);
          setOpen(true);
        }}
      >
        <ClapperboardIcon aria-hidden="true" />
        Start a project
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-120">
          <StartProjectForm
            key={formKey}
            detail={detail}
            workspaceParam={workspaceParam}
            onDone={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function StartProjectForm({
  detail,
  workspaceParam,
  onDone,
}: {
  detail: ResearchPostDetail;
  workspaceParam: string;
  onDone: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(() => projectTitleFor(detail));
  const [brief, setBrief] = useState(() => projectBriefFor(detail));
  const [titleError, setTitleError] = useState<string | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  const start = useMutation({
    mutationFn: (body: { title: string; brief?: string }) =>
      api.request("research.posts.toProject", {
        params: { id: detail.post.id },
        body: { ...body, clientRequestId: requestId },
      }),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (start.isPending || start.isSuccess) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setTitleError("Give the project a title.");
      titleRef.current?.focus();
      return;
    }
    setTitleError(null);
    const trimmedBrief = brief.trim();
    start.mutate(
      { title: trimmed, ...(trimmedBrief ? { brief: trimmedBrief } : {}) },
      {
        onSuccess: ({ project, reused }) => {
          void queryClient.invalidateQueries({ queryKey: studioKeys.pages(project.workspaceId) });
          toast.success(reused ? "Opening the project you started" : "Project started");
          onDone();
          void navigate({
            to: "/w/$workspace/studio/projects/$projectId",
            params: { workspace: workspaceParam, projectId: project.id },
          });
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't start the project.")),
      },
    );
  };

  const busy = start.isPending || start.isSuccess;
  const ids = { title: `${id}-title`, titleError: `${id}-title-error`, brief: `${id}-brief` };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Start a project from this post</DialogTitle>
        <DialogDescription>
          The post becomes the project's link source.
          {detail.intel
            ? " Its breakdown and keyframes come along as outputs, so you can write a script at once."
            : " Extract it first to bring its breakdown along."}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.title}>Title</Label>
        <Input
          ref={titleRef}
          id={ids.title}
          value={title}
          maxLength={TITLE_MAX}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? ids.titleError : undefined}
          onChange={(event) => setTitle(event.target.value)}
        />
        {titleError ? (
          <p id={ids.titleError} role="alert" className="text-destructive text-sm">
            {titleError}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.brief}>Brief</Label>
        <Textarea
          id={ids.brief}
          value={brief}
          maxLength={BRIEF_MAX}
          rows={4}
          placeholder="What you want to make of it"
          onChange={(event) => setBrief(event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={start.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          <ButtonLabel labels={["Start project", "Starting…"]}>
            {busy ? "Starting…" : "Start project"}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
