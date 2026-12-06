import {
  PROGRESS_STEP_LABELS,
  PROGRESS_STEP_STATUSES,
  type ProgressStepStatus,
  STUDIO_LIMITS,
  type StudioRun,
  type StudioStage,
  type StudioStageReview,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Label } from "@loomcast/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@loomcast/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Textarea } from "@loomcast/ui/components/textarea";
import { cn } from "@loomcast/ui/lib/cn";
import { type ReactNode, useId, useState } from "react";
import { RelativeTime } from "@/components/RelativeTime";
import { SkillName } from "@/features/skills/links";
import { errorMessage } from "@/lib/api";
import { REVIEW_STATE_LABELS, STAGE_STATUS_LABELS, toolCommand } from "./format";
import { useSetPipeline } from "./queries";

/** Says where a reported stage's status comes from; its select is locked. */
export const REPORTED_BY = "Reported by content-machine";

/** The stage's newest review in a few lines: its state, who asked or decided, and the note. */
function LatestReview({ review }: { review: StudioStageReview }) {
  const summary = review.summary.replace(/\s+/g, " ").trim();
  return (
    <div
      data-slot="stage-review-latest"
      className={cn(
        "grid gap-1 rounded-md px-3 py-2 text-small",
        review.state === "requested" ? "bg-status-amber/10" : "bg-secondary",
      )}
    >
      <span className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="font-medium text-foreground">{REVIEW_STATE_LABELS[review.state]}</span>
        <span className="text-muted-foreground">· round {review.round}</span>
      </span>
      <span className="text-text-2">
        {review.state === "requested" ? (
          <>
            Asked by {review.requestedBy.label} <RelativeTime value={review.requestedAt} />. Approve
            or ask for changes on Workspace.
          </>
        ) : (
          <>
            {review.decidedBy?.label ?? "Someone"}{" "}
            {review.decidedAt ? <RelativeTime value={review.decidedAt} /> : null}
            {review.decisionNote ? `: ${review.decisionNote}` : "."}
          </>
        )}
      </span>
      {review.state === "requested" && summary ? (
        <span className="line-clamp-3 text-muted-foreground">{summary}</span>
      ) : null}
    </div>
  );
}

/**
 * A stage's details over the strip: its status (locked when a progress report sets it), its
 * newest review, the assigned skill, a note, and the runs filed under it.
 */
export function StagePopover({
  stage,
  review = null,
  runs,
  readOnly,
  projectId,
  children,
}: {
  stage: StudioStage;
  /** The stage's newest review, if one was asked for. */
  review?: StudioStageReview | null;
  runs: readonly StudioRun[];
  readOnly: boolean;
  projectId: string;
  children: ReactNode;
}) {
  const id = useId();
  const setPipeline = useSetPipeline(projectId);
  const [note, setNote] = useState(stage.note ?? "");
  const reported = stage.statusSource === "reported";
  const label = PROGRESS_STEP_LABELS[stage.key];
  const noteChanged = note.trim() !== (stage.note ?? "");

  return (
    <Popover
      onOpenChange={(open) => {
        if (open) setNote(stage.note ?? "");
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="grid w-80 gap-3" aria-label={`${label} stage`}>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-heading text-foreground">{label}</h3>
          {reported ? (
            <span className="text-small text-muted-foreground">{REPORTED_BY}</span>
          ) : null}
        </div>

        {review ? <LatestReview review={review} /> : null}

        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-status`}>Status</Label>
          <Select
            value={stage.status}
            disabled={readOnly || reported || setPipeline.isPending}
            onValueChange={(value) =>
              setPipeline.mutate({
                stages: [{ key: stage.key, status: value as ProgressStepStatus }],
              })
            }
          >
            <SelectTrigger id={`${id}-status`} className="w-full">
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
        </div>

        <div className="grid gap-1 text-small">
          <span className="font-medium text-control">Skill</span>
          {stage.skill ? (
            <span className="flex items-baseline gap-1.5">
              <SkillName name={stage.skill.name} />
              {stage.skill.version !== null ? (
                <span className="text-muted-foreground tabular-nums">v{stage.skill.version}</span>
              ) : null}
            </span>
          ) : (
            <span className="text-muted-foreground">No skill yet. Assign one on Pipeline.</span>
          )}
          {stage.tool ? (
            <span className="font-mono text-2xs text-muted-foreground">{stage.tool}</span>
          ) : null}
        </div>

        {stage.error ? <p className="text-small text-status-red">{stage.error}</p> : null}

        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-note`}>Note</Label>
          <Textarea
            id={`${id}-note`}
            value={note}
            rows={2}
            disabled={readOnly}
            maxLength={STUDIO_LIMITS.stageNote}
            onChange={(event) => setNote(event.target.value)}
          />
          {readOnly ? null : (
            <div className="flex items-center justify-end gap-2">
              {setPipeline.isError ? (
                <span role="alert" className="mr-auto text-small text-destructive">
                  {errorMessage(setPipeline.error)}
                </span>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={!noteChanged || setPipeline.isPending}
                onClick={() =>
                  setPipeline.mutate({
                    stages: [{ key: stage.key, note: note.trim() || null }],
                  })
                }
              >
                <ButtonLabel labels={["Save note", "Saving…"]}>
                  {setPipeline.isPending ? "Saving…" : "Save note"}
                </ButtonLabel>
              </Button>
            </div>
          )}
        </div>

        <div className="grid gap-1">
          <span className="font-medium text-control">Runs</span>
          {runs.length === 0 ? (
            <span className="text-small text-muted-foreground">No runs filed here.</span>
          ) : (
            <ul className="grid gap-0.5 text-small">
              {runs.slice(0, 6).map((run) => (
                <li key={run.id} className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-2xs">{toolCommand(run.tool)}</span>
                  <span className="text-muted-foreground">{run.status}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
