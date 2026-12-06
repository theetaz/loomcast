import {
  deriveArtifactStage,
  latestStudioReviews,
  PROGRESS_STEPS,
  type ProgressStepKey,
  STUDIO_SCRIPT_DRAFT_ROLE,
  STUDIO_SCRIPT_FINAL_ROLE,
  type StudioArtifact,
  type StudioComment,
  type StudioProjectDetail,
  type StudioRun,
  type StudioStage,
  type StudioStageReview,
} from "@loomcast/contracts";

/** How a node of the stage map reads: its status, or that it waits for the owner's review. */
export type StageNodeState = "done" | "active" | "review" | "failed" | "pending" | "skipped";

/** A stage's node state: an open review wins over the status. */
export function stageNodeState(
  stage: Pick<StudioStage, "status">,
  review: Pick<StudioStageReview, "state"> | null | undefined,
): StageNodeState {
  if (review?.state === "requested") return "review";
  return stage.status;
}

/** Whether the connector after a stage is drawn filled: the work went past it. */
export function connectorFilled(stage: Pick<StudioStage, "status">): boolean {
  return stage.status === "done" || stage.status === "skipped";
}

/** The stages waiting for the owner's review, in pipeline order. */
export function stagesAwaitingReview(detail: StudioProjectDetail): StudioStageReview[] {
  const latest = latestStudioReviews(detail.reviews);
  return PROGRESS_STEPS.flatMap((key) => {
    const review = latest.get(key);
    return review?.state === "requested" ? [review] : [];
  });
}

/** The stage an artifact is filed under: its own, else the run's, else its role's. */
export function artifactStage(
  artifact: Pick<StudioArtifact, "stage" | "role" | "runId">,
  runs: readonly Pick<StudioRun, "id" | "stage">[],
): ProgressStepKey | null {
  if (artifact.stage !== undefined) return artifact.stage;
  const run = artifact.runId ? runs.find((entry) => entry.id === artifact.runId) : undefined;
  return deriveArtifactStage({ role: artifact.role, runStage: run?.stage ?? null });
}

/**
 * The stage the page opens on without `?stage`: the stage of the artifact a link names, else the
 * first stage waiting for the owner's review, else the project's current stage.
 */
export function defaultStage(detail: StudioProjectDetail, artifactId?: string): ProgressStepKey {
  if (artifactId) {
    const artifact = detail.artifacts.find((entry) => entry.id === artifactId);
    const stage = artifact ? artifactStage(artifact, detail.runs) : null;
    if (stage) return stage;
  }
  return stagesAwaitingReview(detail)[0]?.stage ?? detail.project.stage;
}

/** The stage before (-1) or after (+1) one, or null at either end. */
export function neighbourStage(key: ProgressStepKey, by: -1 | 1): ProgressStepKey | null {
  return PROGRESS_STEPS[PROGRESS_STEPS.indexOf(key) + by] ?? null;
}

/** Script versions show in the Script card, so the Script stage's outputs leave them out. */
const SCRIPT_CARD_ROLES = new Set<string>([STUDIO_SCRIPT_DRAFT_ROLE, STUDIO_SCRIPT_FINAL_ROLE]);

/**
 * A stage's outputs for its Outputs card, pinned first, then oldest first. Research leaves out
 * the outputs of runs (its Sources card lists every run and the run Outputs card opens them), and
 * Script leaves out the script versions (the Script card shows them).
 */
export function stageArtifacts(
  detail: Pick<StudioProjectDetail, "artifacts" | "runs">,
  stage: ProgressStepKey,
): StudioArtifact[] {
  return detail.artifacts
    .filter((artifact) => artifactStage(artifact, detail.runs) === stage)
    .filter((artifact) => !(stage === "research" && artifact.runId))
    .filter((artifact) => !(stage === "script" && SCRIPT_CARD_ROLES.has(artifact.role)))
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.role.localeCompare(b.role) ||
        a.position - b.position,
    );
}

/** The runs filed under a stage, newest first. */
export function stageRuns(runs: readonly StudioRun[], stage: ProgressStepKey): StudioRun[] {
  return runs
    .filter((run) => run.stage === stage)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The comments on a stage itself, oldest first. */
export function stageComments(
  comments: readonly StudioComment[],
  stage: ProgressStepKey,
): StudioComment[] {
  return comments
    .filter((comment) => comment.target.type === "stage" && comment.target.id === stage)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
