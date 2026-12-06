import {
  isStoryboardArtifact,
  PROGRESS_STEP_LABELS,
  STUDIO_LIMITS,
  type StudioArtifact,
  type StudioProjectDetail,
  type StudioStageReview,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { Label } from "@loomcast/ui/components/label";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Textarea } from "@loomcast/ui/components/textarea";
import { cn } from "@loomcast/ui/lib/cn";
import {
  CheckIcon,
  EyeIcon,
  FileIcon,
  FileTextIcon,
  FilmIcon,
  ImageIcon,
  LayoutPanelTopIcon,
  type LucideIcon,
  MessageSquareWarningIcon,
  MusicIcon,
  TableIcon,
} from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { RelativeTime } from "@/components/RelativeTime";
import { Markdown } from "@/features/conversation/Markdown";
import { errorMessage } from "@/lib/api";
import { ArtifactViewer, DownloadArtifact } from "./ArtifactViewer";
import { ReviewDecisionNote } from "./ChatApproval";
import { REVIEW_STATE_LABELS } from "./format";
import { useDecideReview } from "./queries";
import { StoryboardLauncher } from "./StoryboardView";

const KIND_ICONS: Record<StudioArtifact["kind"], LucideIcon> = {
  document: FileTextIcon,
  data: TableIcon,
  image: ImageIcon,
  audio: MusicIcon,
  video: FilmIcon,
  file: FileIcon,
};

/** The reviews waiting for the owner, one per stage, in pipeline order. */
export function openReviews(detail: StudioProjectDetail): StudioStageReview[] {
  const order = new Map(detail.project.pipeline.map((stage, index) => [stage.key, index]));
  return detail.reviews
    .filter((review) => review.state === "requested")
    .sort((a, b) => (order.get(a.stage) ?? 0) - (order.get(b.stage) ?? 0));
}

/** One artifact a review lists: a button that opens it large. */
function ReviewArtifact({ artifact }: { artifact: StudioArtifact }) {
  const [open, setOpen] = useState(false);
  const storyboard = isStoryboardArtifact(artifact);
  const Icon = storyboard ? LayoutPanelTopIcon : KIND_ICONS[artifact.kind];
  return (
    <li>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} className="max-w-full">
        <Icon aria-hidden="true" />
        <span className="truncate">{artifact.title}</span>
        {storyboard ? <span className="text-muted-foreground">· Storyboard</span> : null}
      </Button>
      {storyboard ? (
        <StoryboardLauncher artifact={artifact} open={open} onOpenChange={setOpen} />
      ) : (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="flex max-h-[94svh] flex-col sm:max-w-4xl">
            <div className="flex flex-wrap items-center gap-2 pr-8">
              <DialogTitle className="mr-auto min-w-0 truncate">{artifact.title}</DialogTitle>
              <DownloadArtifact artifact={artifact} variant="outline" />
            </div>
            <DialogDescription className="font-mono text-2xs">{artifact.role}</DialogDescription>
            <ScrollArea className="min-h-0 flex-1" viewportClassName="max-h-[78svh] pr-3">
              <ArtifactViewer artifact={artifact} />
            </ScrollArea>
          </DialogContent>
        </Dialog>
      )}
    </li>
  );
}

/** Earlier rounds of a stage's review, newest first: who decided, when and why. */
function ReviewHistory({ rounds }: { rounds: readonly StudioStageReview[] }) {
  if (rounds.length === 0) return null;
  return (
    <details className="group text-small">
      <summary className="cursor-pointer select-none text-muted-foreground hover:text-foreground">
        Earlier rounds ({rounds.length})
      </summary>
      <ol aria-label="Earlier rounds" className="mt-2 grid gap-2">
        {rounds.map((round) => (
          <li key={round.id} className="grid gap-0.5 rounded-md bg-secondary px-3 py-2">
            <span className="flex flex-wrap items-baseline gap-x-2 text-text-2">
              <span className="font-medium text-foreground">Round {round.round}</span>
              <span>{REVIEW_STATE_LABELS[round.state]}</span>
              {round.decidedBy ? <span>by {round.decidedBy.label}</span> : null}
              {round.decidedAt ? (
                <RelativeTime value={round.decidedAt} className="text-muted-foreground" />
              ) : null}
            </span>
            <ReviewDecisionNote review={round} />
          </li>
        ))}
      </ol>
    </details>
  );
}

/**
 * A stage that waits for the owner, at the top of the Workspace tab: what the producer asks to
 * look at, the outputs to open (a storyboard opens large), Approve, or Request changes with a
 * note, and the stage's earlier rounds.
 */
export function StageReviewCard({
  review,
  detail,
  readOnly,
}: {
  review: StudioStageReview;
  detail: StudioProjectDetail;
  readOnly: boolean;
}) {
  const id = useId();
  const decide = useDecideReview();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState(false);
  const stage = PROGRESS_STEP_LABELS[review.stage];
  const byId = new Map(detail.artifacts.map((artifact) => [artifact.id, artifact]));
  const artifacts = review.artifactIds.flatMap((artifactId) => {
    const artifact = byId.get(artifactId);
    return artifact ? [artifact] : [];
  });
  const missing = review.artifactIds.length - artifacts.length;
  const earlier = detail.reviews.filter(
    (entry) => entry.stage === review.stage && entry.id !== review.id,
  );

  const submit = (decision: "approve" | "changes") => {
    if (decision === "changes" && note.trim() === "") {
      setNoteError(true);
      return;
    }
    decide.mutate(
      { id: review.id, decision, ...(decision === "changes" ? { note: note.trim() } : {}) },
      {
        onSuccess: () => {
          toast.success(
            decision === "approve"
              ? `${stage} approved`
              : `Changes asked for on ${stage.toLowerCase()}`,
          );
          setAsking(false);
          setNote("");
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-slot="stage-review"
      data-stage={review.stage}
      className="flex min-w-0 flex-col gap-4 rounded-xl bg-card p-(--card-pad) text-card-foreground shadow-card ring-2 ring-status-amber/70"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span
          aria-hidden="true"
          className="flex size-8 items-center justify-center rounded-full bg-status-amber/15 text-status-amber"
        >
          <EyeIcon className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 id={`${id}-title`} className="text-heading text-foreground">
            Needs your review: {stage}
          </h2>
          <p className="m-0 flex flex-wrap gap-x-1.5 text-small text-muted-foreground">
            <span>Round {review.round}</span>
            <span aria-hidden="true">·</span>
            <span>Asked by {review.requestedBy.label}</span>
            <RelativeTime value={review.requestedAt} />
          </p>
        </div>
      </header>

      <div className="text-body">
        <Markdown text={review.summary} />
      </div>

      {review.artifactIds.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="text-small font-medium text-muted-foreground">To look at</h3>
          <ul aria-label="Outputs to review" className="flex flex-wrap gap-2">
            {artifacts.map((artifact) => (
              <ReviewArtifact key={artifact.id} artifact={artifact} />
            ))}
          </ul>
          {missing > 0 ? (
            <p className="m-0 text-small text-muted-foreground">
              {missing === 1 ? "One output was removed." : `${missing} outputs were removed.`}
            </p>
          ) : null}
        </div>
      ) : null}

      {readOnly ? null : asking ? (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-note`}>What should change?</Label>
          <Textarea
            id={`${id}-note`}
            value={note}
            rows={3}
            autoFocus
            maxLength={STUDIO_LIMITS.reviewNote}
            aria-invalid={noteError || undefined}
            aria-describedby={noteError ? `${id}-note-error` : undefined}
            onChange={(event) => {
              setNote(event.target.value);
              if (event.target.value.trim() !== "") setNoteError(false);
            }}
          />
          {noteError ? (
            <p id={`${id}-note-error`} role="alert" className="m-0 text-small text-destructive">
              Say what should change, so the producer knows what to do.
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="ghost"
              disabled={decide.isPending}
              onClick={() => {
                setAsking(false);
                setNoteError(false);
              }}
            >
              Cancel
            </Button>
            <Button disabled={decide.isPending} onClick={() => submit("changes")}>
              <MessageSquareWarningIcon aria-hidden="true" />
              <ButtonLabel labels={["Send changes", "Sending…"]}>
                {decide.isPending ? "Sending…" : "Send changes"}
              </ButtonLabel>
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button disabled={decide.isPending} onClick={() => submit("approve")}>
            <CheckIcon aria-hidden="true" />
            <ButtonLabel labels={["Approve", "Approving…"]}>
              {decide.isPending ? "Approving…" : "Approve"}
            </ButtonLabel>
          </Button>
          <Button variant="outline" disabled={decide.isPending} onClick={() => setAsking(true)}>
            <MessageSquareWarningIcon aria-hidden="true" />
            Request changes
          </Button>
        </div>
      )}

      <ReviewHistory rounds={earlier} />
    </section>
  );
}

/** Every stage waiting for the owner, as review cards; nothing when none waits. */
export function StageReviews({
  detail,
  readOnly,
  className,
}: {
  detail: StudioProjectDetail;
  readOnly: boolean;
  className?: string;
}) {
  const open = openReviews(detail);
  if (open.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-(--grid-gap)", className)}>
      {open.map((review) => (
        <StageReviewCard key={review.id} review={review} detail={detail} readOnly={readOnly} />
      ))}
    </div>
  );
}
