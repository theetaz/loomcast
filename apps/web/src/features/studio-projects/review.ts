import { isActiveStudioRunStatus, type StudioRun } from "@loomcast/contracts";

// The eye review of an analysis (spec 3c): which review belongs to which analysis, the order a
// source's runs read in, and what the Outputs card says about whether shots were checked.

/** Whether a run is an analysis `cm analyze` made (an eye review can check it). */
export function isAnalysis(run: Pick<StudioRun, "kind" | "tool">): boolean {
  return run.kind === "tool" && run.tool === "cm.analyze";
}

/** The newest review of `analysis` among `runs`, or null. */
export function reviewOf(analysis: StudioRun, runs: readonly StudioRun[]): StudioRun | null {
  return (
    runs
      .filter((run) => run.kind === "review" && run.parentRunId === analysis.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
  );
}

/**
 * Whether "Check by eye" is offered on an analysis: it succeeded on a studio Mac, `cm` did not
 * mark it reviewed, and no review of it is queued, running or done.
 */
export function canCheckByEye(analysis: StudioRun, runs: readonly StudioRun[]): boolean {
  if (!isAnalysis(analysis) || analysis.status !== "succeeded") return false;
  if (analysis.executor !== "agent" || analysis.data.reviewed === true) return false;
  const review = reviewOf(analysis, runs);
  return !review || !(isActiveStudioRunStatus(review.status) || review.status === "succeeded");
}

/**
 * A source's runs as its row lists them: newest first, with each review right under the analysis
 * it checks, so the row reads `✓ cm analyze · Mac mini` then `● Eye review · running`.
 */
export function orderSourceRuns(runs: readonly StudioRun[]): StudioRun[] {
  const newest = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const listed = new Set(newest.map((run) => run.id));
  const followers = (parent: StudioRun) =>
    newest.filter((run) => run.kind === "review" && run.parentRunId === parent.id);
  const ordered: StudioRun[] = [];
  for (const run of newest) {
    if (run.kind === "review" && run.parentRunId && listed.has(run.parentRunId)) continue;
    ordered.push(run, ...followers(run));
  }
  return ordered;
}

export type CheckedState =
  | { state: "checked"; text: string }
  | { state: "checking"; text: string }
  | { state: "unchecked" }
  | { state: "none" };

/**
 * What the Outputs card says over the selected run's outputs: "Checked by eye · 3 of 14 shots
 * changed · Mac mini" once a review succeeded, that a review is under way, the amber "not
 * checked" line for an analysis nobody checked, or nothing.
 */
export function checkedState(run: StudioRun, runs: readonly StudioRun[]): CheckedState {
  const review = run.kind === "review" ? run : isAnalysis(run) ? reviewOf(run, runs) : null;
  if (review?.status === "succeeded") {
    const { shots, changedShots } = review.data;
    return {
      state: "checked",
      text: [
        "Checked by eye",
        typeof shots === "number" && typeof changedShots === "number"
          ? `${changedShots} of ${shots} shots changed`
          : null,
        review.device?.name ?? null,
      ]
        .filter(Boolean)
        .join(" · "),
    };
  }
  if (review && isActiveStudioRunStatus(review.status)) {
    return {
      state: "checking",
      text:
        review.status === "running"
          ? `Being checked by eye${review.device ? ` on ${review.device.name}` : ""}.`
          : "Waiting to be checked by eye.",
    };
  }
  if (isAnalysis(run) && run.data.reviewed === false) return { state: "unchecked" };
  return { state: "none" };
}

/**
 * Where "Create a skill from this analysis" goes: Skills > Drafts, which opens its dialog for the
 * project and the analysis run to learn from (without `runId`, the newest reviewed analysis).
 */
// TODO(F): replace with `newSkillDraftHref` from `features/skill-drafts/format.ts` on merge.
export function newSkillDraftHref(
  workspaceSlug: string,
  projectId: string,
  runId?: string,
): string {
  const search = new URLSearchParams({ project: projectId, ...(runId ? { run: runId } : {}) });
  return `/w/${workspaceSlug}/studio/skills/drafts?${search.toString()}`;
}
