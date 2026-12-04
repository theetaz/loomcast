import {
  defaultSkillDraftName,
  SKILL_NAME_RE,
  STUDIO_LIMITS,
  STUDIO_SCRIPT_FINAL_ROLE,
  type StudioArtifact,
  type StudioProjectDetail,
  type StudioRun,
} from "@loomcast/contracts";

/** The roles of an analysis a skill learns from by default: the workflow, the video, the script and the storyboard. */
export const DEFAULT_ANALYSIS_ROLES = [
  "analysis.workflow",
  "analysis.video",
  "analysis.script",
  "analysis.storyboard",
] as const;

/** At most this many artifacts go to the author, as for any skill run. */
export const MAX_LEARN_FROM = STUDIO_LIMITS.contextArtifacts;

/** A succeeded analysis or eye review, which a skill can learn from. */
export function isAnalysisRun(run: StudioRun): boolean {
  return run.status === "succeeded" && (run.tool === "cm.analyze" || run.kind === "review");
}

function reviewed(run: StudioRun): boolean {
  return run.kind === "review" || run.data.reviewed === true;
}

/**
 * The analysis to learn from: the run named by the address when it is a succeeded analysis or
 * review; otherwise the newest one checked by eye, else the newest analysis. Null without one.
 */
export function pickAnalysisRun(
  detail: Pick<StudioProjectDetail, "runs">,
  runId?: string | null,
): StudioRun | null {
  const runs = detail.runs
    .filter(isAnalysisRun)
    .sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt));
  const named = runId ? runs.find((run) => run.id === runId) : undefined;
  return named ?? runs.find(reviewed) ?? runs[0] ?? null;
}

/**
 * What the dialog ticks to begin with: the chosen analysis's workflow, video, script and
 * storyboard, the newest final script, and the pinned notes; at most `MAX_LEARN_FROM`.
 */
export function defaultLearnFrom(
  detail: Pick<StudioProjectDetail, "artifacts">,
  analysis: StudioRun | null,
): string[] {
  const byNewest = [...detail.artifacts].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const fromAnalysis = analysis
    ? DEFAULT_ANALYSIS_ROLES.flatMap((role) => {
        const artifact = byNewest.find(
          (entry) => entry.runId === analysis.id && entry.role === role,
        );
        return artifact ? [artifact.id] : [];
      })
    : [];
  const finalScript = byNewest.find((entry) => entry.role === STUDIO_SCRIPT_FINAL_ROLE);
  const notes = byNewest.filter((entry) => entry.pinned && entry.role.startsWith("notes."));
  const ids = [
    ...fromAnalysis,
    ...(finalScript ? [finalScript.id] : []),
    ...notes.map((n) => n.id),
  ];
  return [...new Set(ids)].slice(0, MAX_LEARN_FROM);
}

/** The artifacts as the dialog lists them: pinned first, then newest first. */
export function learnFromOptions(artifacts: readonly StudioArtifact[]): StudioArtifact[] {
  return [...artifacts].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt),
  );
}

/** The handle of the post an analysis read, such as `mildly.elsewhere`, or null. */
export function sourceHandle(
  detail: Pick<StudioProjectDetail, "sources">,
  analysis: StudioRun | null,
): string | null {
  const source = detail.sources.find((entry) => entry.id === analysis?.sourceId);
  if (!source) return null;
  const handle = source.facts.handle;
  if (typeof handle === "string" && handle.trim() !== "") return handle;
  return source.title?.startsWith("@") ? source.title.slice(1) : null;
}

/** The name the dialog suggests: `<workspace-slug>-<source-handle>-style`. */
export function suggestedDraftName(
  workspaceSlug: string,
  detail: Pick<StudioProjectDetail, "sources">,
  analysis: StudioRun | null,
): string {
  return defaultSkillDraftName(workspaceSlug, sourceHandle(detail, analysis));
}

/**
 * Why a draft cannot take `name`, or null. A name follows the skill name rule, is not held by an
 * open draft of this workspace, and is not a published skill unless it starts with this
 * workspace's slug (its own skills, which publishing gives a new version).
 */
export function draftNameProblem(
  name: string,
  context: {
    workspaceSlug: string;
    publishedNames: ReadonlySet<string>;
    openDraftNames: ReadonlySet<string>;
  },
): string | null {
  if (name === "") return "Name the skill.";
  if (!SKILL_NAME_RE.test(name)) {
    return "Use 1 to 64 lowercase letters, digits and hyphens, starting with a letter or digit.";
  }
  if (context.openDraftNames.has(name.toLowerCase())) {
    return "A draft with this name is open already.";
  }
  if (!name.startsWith(`${context.workspaceSlug}-`) && context.publishedNames.has(name)) {
    return `A published skill has this name. Start it with "${context.workspaceSlug}-".`;
  }
  return null;
}
