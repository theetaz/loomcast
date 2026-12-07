import {
  latestStudioReviews,
  PROGRESS_STEP_LABELS,
  PROGRESS_STEP_STATUSES,
  PROGRESS_STEPS,
  type ProgressStepKey,
  type ProgressStepStatus,
  STUDIO_LIMITS,
  type StudioArtifact,
  type StudioCreatedVia,
  type StudioProjectDetail,
  type StudioStage,
  type StudioStageReview,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Label } from "@loomcast/ui/components/label";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Textarea } from "@loomcast/ui/components/textarea";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileIcon,
  MessageSquareIcon,
  PencilIcon,
  PinIcon,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { RelativeTime } from "@/components/RelativeTime";
import { messagesQueryOptions } from "@/features/conversation/queries";
import { SkillName } from "@/features/skills/links";
import { errorMessage } from "@/lib/api";
import { BriefCard } from "./BriefCard";
import { ReviewDecisionNote } from "./ChatApproval";
import { StageComments } from "./Discussion";
import { REPORTED_BY, REVIEW_STATE_LABELS, STAGE_STATUS_LABELS } from "./format";
import { ModelChip } from "./ModelChip";
import { ArtifactPane } from "./OutputsCard";
import { useSetPipeline } from "./queries";
import { SOURCE_PLATFORM_LABELS } from "./run-words";
import { sourceFacts } from "./SourceRow";
import { NodeMark } from "./StageMap";
import { StageReviewCard } from "./StageReviewCard";
import {
  neighbourStage,
  stageArtifacts,
  stageComments,
  stageNodeState,
  stagesAwaitingReview,
} from "./stage-map";

/** What a stage's outputs card says while it holds nothing yet. */
export const STAGE_EMPTY: Record<ProgressStepKey, string> = {
  idea: "The brief and the sources say how the project began.",
  research: "Nothing filed under research yet. Add a source and run Analyse, or ask in the chat.",
  script: "No script yet. Write one with a skill, or ask in the chat for a draft.",
  voice: "No voice takes yet. They show here once the producer records one.",
  visuals: "No looks, stills or boards yet. They show here as the producer makes them.",
  render: "Nothing rendered yet. Renders show here with a player.",
  checks: "No checks yet. The reel checks show here once they run.",
  ready: "Not ready yet. When every check passes, the post is ready to schedule.",
  scheduled: "Not scheduled yet. Link a Library item and schedule it from the calendar.",
  published: "Not published yet.",
};

const CREATED_VIA: Record<StudioCreatedVia, string> = {
  ui: "in the app",
  mcp: "by an agent",
  producer: "by the studio agent",
};

/** The banner over the map: each stage waiting for the owner, a button that opens it. */
export function ReviewBanner({
  detail,
  selected,
  onSelect,
}: {
  detail: StudioProjectDetail;
  selected: ProgressStepKey;
  onSelect: (key: ProgressStepKey) => void;
}) {
  const waiting = stagesAwaitingReview(detail);
  if (waiting.length === 0) return null;
  return (
    <section
      aria-label="Waiting for your review"
      data-slot="review-banner"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-status-amber/10 px-(--card-pad) py-2.5 text-body"
    >
      <span className="flex items-center gap-2 text-foreground">
        <EyeIcon aria-hidden="true" className="size-4 text-status-amber" />
        Waiting for your review
      </span>
      <ul className="flex flex-wrap gap-1.5">
        {waiting.map((review) => (
          <li key={review.id}>
            <Button
              size="xs"
              variant={review.stage === selected ? "secondary" : "outline"}
              aria-current={review.stage === selected ? "true" : undefined}
              onClick={() => onSelect(review.stage)}
            >
              {PROGRESS_STEP_LABELS[review.stage]}
              <span className="text-muted-foreground tabular-nums">· round {review.round}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One line of the stage header's facts: a term over its value. */
function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-small text-muted-foreground">{term}</dt>
      <dd className="m-0 min-w-0 text-small text-text-2">{children}</dd>
    </div>
  );
}

/** The newest decided review of a stage, in one line. */
function DecidedReview({ review }: { review: StudioStageReview }) {
  return (
    <p data-slot="stage-review-latest" className="m-0 text-small text-text-2">
      <span className="font-medium text-foreground">{REVIEW_STATE_LABELS[review.state]}</span>
      {` · round ${review.round}`}
      {review.decidedBy ? ` by ${review.decidedBy.label}` : ""}
      {review.decidedAt ? (
        <>
          {" "}
          <RelativeTime value={review.decidedAt} className="text-muted-foreground" />
        </>
      ) : null}
      <ReviewDecisionNote review={review} inline />
    </p>
  );
}

/**
 * The selected stage's header: its name and mark, Previous and Next, its status (locked when a
 * progress report sets it), skill, when it started and finished, its newest decided review, and
 * the note, edited in place.
 */
function StageHeader({
  stage,
  review,
  readOnly,
  projectId,
  onSelect,
  onComment,
}: {
  stage: StudioStage;
  review: StudioStageReview | null;
  readOnly: boolean;
  projectId: string;
  onSelect: (key: ProgressStepKey) => void;
  onComment?: (() => void) | undefined;
}) {
  const id = useId();
  const setPipeline = useSetPipeline(projectId);
  const [note, setNote] = useState<string | null>(null);
  const reported = stage.statusSource === "reported";
  const label = PROGRESS_STEP_LABELS[stage.key];
  const previous = neighbourStage(stage.key, -1);
  const next = neighbourStage(stage.key, 1);
  const position = PROGRESS_STEPS.indexOf(stage.key) + 1;

  const saveNote = () => {
    if (note === null) return;
    const value = note.trim() || null;
    if (value === (stage.note ?? null)) {
      setNote(null);
      return;
    }
    setPipeline.mutate(
      { stages: [{ key: stage.key, note: value }] },
      { onSuccess: () => setNote(null) },
    );
  };

  return (
    <section
      aria-label={`${label} stage`}
      data-slot="stage-header"
      className="flex min-w-0 flex-col gap-4 rounded-xl bg-card p-(--card-pad) text-card-foreground shadow-card"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <NodeMark state={stageNodeState(stage, review)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 id={`${id}-title`} className="text-heading text-foreground">
            {label}
          </h2>
          <span className="text-small text-muted-foreground tabular-nums">
            Stage {position} of {PROGRESS_STEPS.length}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {onComment ? (
            <Button size="sm" variant="ghost" onClick={onComment}>
              <MessageSquareIcon aria-hidden="true" />
              Comment
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            disabled={previous === null}
            aria-label={previous ? `Previous stage: ${PROGRESS_STEP_LABELS[previous]}` : undefined}
            onClick={() => previous && onSelect(previous)}
          >
            <ChevronLeftIcon aria-hidden="true" />
            <span className="max-sm:sr-only">
              {previous ? PROGRESS_STEP_LABELS[previous] : "Previous"}
            </span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={next === null}
            aria-label={next ? `Next stage: ${PROGRESS_STEP_LABELS[next]}` : undefined}
            onClick={() => next && onSelect(next)}
          >
            <span className="max-sm:sr-only">{next ? PROGRESS_STEP_LABELS[next] : "Next"}</span>
            <ChevronRightIcon aria-hidden="true" />
          </Button>
        </div>
      </div>

      <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[minmax(10rem,14rem)_minmax(0,1fr)_auto]">
        <div className="flex min-w-0 flex-col gap-1">
          <dt>
            <Label htmlFor={`${id}-status`} className="text-small text-muted-foreground">
              Status
            </Label>
          </dt>
          <dd className="m-0 flex flex-col gap-1">
            <Select
              value={stage.status}
              disabled={readOnly || reported || setPipeline.isPending}
              onValueChange={(value) =>
                setPipeline.mutate({
                  stages: [{ key: stage.key, status: value as ProgressStepStatus }],
                })
              }
            >
              <SelectTrigger id={`${id}-status`} size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROGRESS_STEP_STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {STAGE_STATUS_LABELS[status]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {reported ? (
              <span className="text-2xs text-muted-foreground">{REPORTED_BY}</span>
            ) : null}
          </dd>
        </div>
        <Fact term="Skill">
          {stage.skill ? (
            <span className="flex flex-wrap items-baseline gap-x-1.5">
              <SkillName name={stage.skill.name} />
              {stage.skill.version !== null ? (
                <span className="text-muted-foreground tabular-nums">v{stage.skill.version}</span>
              ) : null}
            </span>
          ) : (
            <span className="text-muted-foreground">No skill yet. Assign one on Pipeline.</span>
          )}
          {stage.tool ? (
            <span className="block font-mono text-2xs text-muted-foreground">{stage.tool}</span>
          ) : null}
        </Fact>
        <Fact term="When">
          {stage.startedAt || stage.finishedAt ? (
            <span className="flex flex-col">
              {stage.startedAt ? (
                <span>
                  Started <RelativeTime value={stage.startedAt} format="relative" />
                </span>
              ) : null}
              {stage.finishedAt ? (
                <span>
                  Finished <RelativeTime value={stage.finishedAt} format="relative" />
                </span>
              ) : null}
            </span>
          ) : (
            <span className="text-muted-foreground">Not started</span>
          )}
        </Fact>
      </dl>

      {stage.error ? (
        <p role="alert" className="m-0 text-small text-status-red">
          {stage.error}
        </p>
      ) : null}
      {review && review.state !== "requested" ? <DecidedReview review={review} /> : null}

      {note !== null ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-note`}>Note</Label>
          <Textarea
            id={`${id}-note`}
            value={note}
            rows={2}
            autoFocus
            maxLength={STUDIO_LIMITS.stageNote}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex items-center justify-end gap-2">
            {setPipeline.isError ? (
              <span role="alert" className="mr-auto text-small text-destructive">
                {errorMessage(setPipeline.error)}
              </span>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => setNote(null)}>
              Cancel
            </Button>
            <Button size="sm" disabled={setPipeline.isPending} onClick={saveNote}>
              <ButtonLabel labels={["Save note", "Saving…"]}>
                {setPipeline.isPending ? "Saving…" : "Save note"}
              </ButtonLabel>
            </Button>
          </div>
        </div>
      ) : stage.note || !readOnly ? (
        <div className="flex items-start gap-2">
          <p
            className={cn(
              "m-0 min-w-0 flex-1 whitespace-pre-wrap text-small",
              stage.note ? "text-text-2" : "text-muted-foreground",
            )}
          >
            {stage.note ?? "No note on this stage."}
          </p>
          {readOnly ? null : (
            <Button size="xs" variant="ghost" onClick={() => setNote(stage.note ?? "")}>
              <PencilIcon aria-hidden="true" />
              {stage.note ? "Edit note" : "Add a note"}
            </Button>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** How the project began: who started it and when, the recipe, its sources and the first ask. */
function OriginCard({ detail }: { detail: StudioProjectDetail }) {
  const { project, sources } = detail;
  const conversationId = project.conversationId;
  const messages = useQuery({
    ...messagesQueryOptions(conversationId ?? ""),
    enabled: conversationId !== null,
  });
  const firstAsk = messages.data?.find((message) => message.role === "user") ?? null;
  return (
    <SectionCard
      title="How it began"
      note={
        <>
          Started <RelativeTime value={project.createdAt} format="relative" />{" "}
          {CREATED_VIA[project.createdVia]}
        </>
      }
      contentClassName="flex flex-col gap-3"
    >
      {project.recipe ? (
        <p className="m-0 flex flex-wrap items-baseline gap-x-1.5 text-small text-text-2">
          <span className="text-muted-foreground">Recipe</span>
          <SkillName name={project.recipe.name} />
        </p>
      ) : null}
      {sources.length > 0 ? (
        <ul aria-label="Sources" className="flex flex-col gap-2">
          {sources.map((source) => (
            <li
              key={source.id}
              className="flex min-w-0 items-start gap-2.5 rounded-lg bg-secondary px-3 py-2"
            >
              {source.url ? (
                <ExternalLinkIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                />
              ) : (
                <FileIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                />
              )}
              <span className="flex min-w-0 flex-col">
                {source.url ? (
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="truncate font-medium text-body text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
                  >
                    {source.title}
                  </a>
                ) : (
                  <span className="truncate font-medium text-body text-foreground">
                    {source.title}
                  </span>
                )}
                <span className="truncate text-small text-muted-foreground">
                  {[
                    source.platform ? (SOURCE_PLATFORM_LABELS[source.platform] ?? null) : null,
                    ...sourceFacts(source),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-small text-muted-foreground">
          No sources. Add a post link or a file on Research.
        </p>
      )}
      {firstAsk ? (
        <figure className="m-0 flex flex-col gap-1">
          <figcaption className="text-small text-muted-foreground">
            First message in the chat
          </figcaption>
          <blockquote className="m-0 line-clamp-4 whitespace-pre-wrap border-border border-l-2 pl-3 text-body text-text-2">
            {firstAsk.content.text}
          </blockquote>
        </figure>
      ) : null}
    </SectionCard>
  );
}

/**
 * A stage's own outputs: chips to pick one (pinned first), then the open one with Pin, Comment,
 * Copy link and Download, drawn by kind (a storyboard as beat cards).
 */
function StageOutputs({
  artifacts,
  readOnly,
  initialId,
  actions,
}: {
  artifacts: readonly StudioArtifact[];
  readOnly: boolean;
  initialId?: string | undefined;
  actions?: (artifact: StudioArtifact) => ReactNode;
}) {
  const [openId, setOpenId] = useState<string | null>(initialId ?? null);
  const open = artifacts.find((artifact) => artifact.id === openId) ?? artifacts[0] ?? null;
  const images = artifacts.filter((entry) => entry.kind === "image" && entry.asset !== null);
  if (!open) return null;
  return (
    <SectionCard
      title="Stage outputs"
      note={`${artifacts.length} filed here`}
      data-slot="stage-outputs"
      contentClassName="flex flex-col gap-3"
    >
      {artifacts.length > 1 ? (
        <ul aria-label="Stage outputs" className="flex flex-wrap gap-1.5">
          {artifacts.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                aria-pressed={entry.id === open.id}
                onClick={() => setOpenId(entry.id)}
                className={cn(
                  "inline-flex h-7 max-w-64 items-center gap-1 rounded-md px-2.5 text-small outline-none ring-1 ring-border ring-inset focus-visible:ring-2 focus-visible:ring-ring",
                  entry.id === open.id
                    ? "bg-secondary text-foreground"
                    : "text-text-2 hover:text-foreground",
                )}
              >
                {entry.pinned ? (
                  <PinIcon aria-label="Pinned" className="size-3 shrink-0 text-muted-foreground" />
                ) : null}
                <span className="truncate">{entry.title}</span>
                <ModelChip model={entry.model} className="h-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <ArtifactPane
        key={open.id}
        artifact={open}
        images={images}
        readOnly={readOnly}
        {...(actions ? { actions } : {})}
      />
    </SectionCard>
  );
}

export interface StageViewProps {
  detail: StudioProjectDetail;
  stage: ProgressStepKey;
  readOnly: boolean;
  /** The id the stage map's selected node controls. */
  id: string;
  onSelect: (key: ProgressStepKey) => void;
  /** Starts a comment on the stage (the Discussion composer, aimed at it). */
  onCommentOnStage?: (() => void) | undefined;
  /** Starts a comment on one of the stage's outputs. */
  onCommentOnArtifact?: ((artifact: StudioArtifact) => void) | undefined;
  /** An output to open first, such as from a copied link. */
  initialArtifactId?: string | undefined;
  /** What only some stages show: the Sources and run outputs on Research, the Script card. */
  extra?: ReactNode;
  /** The stage's runs, drawn by the page; null when it has none to show. */
  runs?: ReactNode;
}

/**
 * Everything about one stage: its header, the review waiting on it, what the stage itself shows
 * (how the project began, the sources, the script), its outputs, its runs and the comments on it.
 * A stage with nothing yet says what will show there.
 */
export function StageView({
  detail,
  stage: key,
  readOnly,
  id,
  onSelect,
  onCommentOnStage,
  onCommentOnArtifact,
  initialArtifactId,
  extra,
  runs,
}: StageViewProps) {
  const stage = detail.project.pipeline.find((entry) => entry.key === key);
  const review = latestStudioReviews(detail.reviews).get(key) ?? null;
  const artifacts = stageArtifacts(detail, key);
  const comments = stageComments(detail.comments, key);
  if (!stage) return null;
  const open = review?.state === "requested" ? review : null;
  const empty =
    key !== "idea" && !open && !extra && artifacts.length === 0 && !runs && comments.length === 0;

  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={`stage-node-${key}`}
      data-slot="stage-view"
      data-stage={key}
      className="flex min-w-0 flex-col gap-(--grid-gap)"
    >
      <StageHeader
        stage={stage}
        review={review}
        readOnly={readOnly}
        projectId={detail.project.id}
        onSelect={onSelect}
        onComment={readOnly ? undefined : onCommentOnStage}
      />
      {open ? <StageReviewCard review={open} detail={detail} readOnly={readOnly} /> : null}
      {key === "idea" ? (
        <>
          <OriginCard detail={detail} />
          <BriefCard project={detail.project} readOnly={readOnly} />
        </>
      ) : null}
      {extra}
      <StageOutputs
        key={key}
        artifacts={artifacts}
        readOnly={readOnly}
        initialId={initialArtifactId}
        {...(onCommentOnArtifact
          ? {
              actions: (artifact: StudioArtifact) => (
                <Button size="xs" variant="ghost" onClick={() => onCommentOnArtifact(artifact)}>
                  <MessageSquareIcon aria-hidden="true" />
                  Comment
                </Button>
              ),
            }
          : {})}
      />
      {runs}
      {comments.length > 0 ? (
        <StageComments detail={detail} comments={comments} readOnly={readOnly} />
      ) : null}
      {empty ? (
        <p
          data-slot="stage-empty"
          className="m-0 rounded-xl bg-card px-(--card-pad) py-4 text-body text-muted-foreground shadow-card"
        >
          {STAGE_EMPTY[key]}
        </p>
      ) : null}
    </div>
  );
}
