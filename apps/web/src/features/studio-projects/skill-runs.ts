import {
  DEFAULT_SKILL_RUN_CONTEXT_ROLES,
  isActiveStudioRunStatus,
  type ProgressStepKey,
  type SkillCatalogEntry,
  type SkillRef,
  STUDIO_LIMITS,
  STUDIO_SCRIPT_DRAFT_ROLE,
  STUDIO_SCRIPT_FINAL_ROLE,
  type StudioArtifact,
  type StudioRun,
} from "@loomcast/contracts";

// Run stage for text stages (spec 3d): which skills can run in a project, what a run reads by
// default, and the script versions a run or a person saves.

/** What a skill run may write in phase 2: text only (decision 14). */
export const TEXT_OUTPUT_TYPES = ["script", "ideas", "analysis", "research"] as const;

/** The output types each text stage's runs write. */
const STAGE_OUTPUTS: Partial<Record<ProgressStepKey, readonly string[]>> = {
  idea: ["ideas"],
  research: ["research", "analysis"],
  script: ["script"],
};

/** Whether a skill writes text, so it can run in a project now. */
export function producesText(skill: Pick<SkillCatalogEntry, "produces">): boolean {
  return (
    skill.produces !== null &&
    (TEXT_OUTPUT_TYPES as readonly string[]).includes(skill.produces.type)
  );
}

/** Whether a stage can be run from the Pipeline tab: its skill writes text. */
export function stageRunnable(
  stageSkill: SkillRef | null,
  catalogue: readonly SkillCatalogEntry[],
): boolean {
  const entry = stageSkill && catalogue.find((skill) => skill.name === stageSkill.name);
  return entry ? producesText(entry) : false;
}

/**
 * The skills a stage can run, for its picker: the stage's own skill first, then the skills that
 * write what the stage makes (a script for Script), then every other skill that writes text.
 */
export function skillsForTextStage(
  catalogue: readonly SkillCatalogEntry[],
  stage: ProgressStepKey,
  stageSkill: SkillRef | null,
): { first: SkillCatalogEntry[]; others: SkillCatalogEntry[] } {
  const writers = catalogue.filter(producesText);
  const own = writers.find((skill) => skill.name === stageSkill?.name);
  const outputs = STAGE_OUTPUTS[stage] ?? [];
  const byName = (a: SkillCatalogEntry, b: SkillCatalogEntry) => a.name.localeCompare(b.name);
  const matching = writers
    .filter((skill) => skill !== own && outputs.includes(skill.produces?.type ?? ""))
    .sort(byName);
  const first = own ? [own, ...matching] : matching;
  return { first, others: writers.filter((skill) => !first.includes(skill)).sort(byName) };
}

/** The artifacts a skill run can read: those with text. */
export function readableArtifacts(artifacts: readonly StudioArtifact[]): StudioArtifact[] {
  return artifacts.filter((artifact) => artifact.hasText);
}

/**
 * What a run reads unless the owner changes it: the pinned artifacts and the newest of each
 * default role (`analysis.workflow`, `analysis.script`, `analysis.video`, `decode.transcript`).
 */
export function defaultContextIds(artifacts: readonly StudioArtifact[]): string[] {
  const readable = readableArtifacts(artifacts);
  const newest = (role: string) =>
    readable
      .filter((artifact) => artifact.role === role)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const ids = new Set(
    readable.filter((artifact) => artifact.pinned).map((artifact) => artifact.id),
  );
  for (const role of DEFAULT_SKILL_RUN_CONTEXT_ROLES) {
    const artifact = newest(role);
    if (artifact) ids.add(artifact.id);
  }
  return [...ids].slice(0, STUDIO_LIMITS.contextArtifacts);
}

/** A stage's skill runs, newest first. */
export function stageSkillRuns(runs: readonly StudioRun[], stage: ProgressStepKey): StudioRun[] {
  return runs
    .filter((run) => run.kind === "skill" && run.stage === stage)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The stage's skill run that is queued or running, if any. */
export function activeSkillRun(runs: readonly StudioRun[], stage: ProgressStepKey) {
  return stageSkillRuns(runs, stage).find((run) => isActiveStudioRunStatus(run.status)) ?? null;
}

/** A script version: a draft numbered from 1 in the order saved, or a final copy. */
export interface ScriptVersion {
  artifact: StudioArtifact;
  /** "v3", or "Final" for a final copy. */
  label: string;
  final: boolean;
}

/**
 * The project's script versions: drafts in the order saved (v1, v2, …), then the final copies.
 * Versions are never overwritten, so the numbers never change.
 */
export function scriptVersions(artifacts: readonly StudioArtifact[]): ScriptVersion[] {
  const order = (a: StudioArtifact, b: StudioArtifact) =>
    a.position - b.position || a.createdAt.localeCompare(b.createdAt);
  const drafts = artifacts.filter((artifact) => artifact.role === STUDIO_SCRIPT_DRAFT_ROLE);
  const finals = artifacts.filter((artifact) => artifact.role === STUDIO_SCRIPT_FINAL_ROLE);
  return [
    ...[...drafts].sort(order).map((artifact, index) => ({
      artifact,
      label: `v${index + 1}`,
      final: false,
    })),
    ...[...finals].sort(order).map((artifact) => ({ artifact, label: "Final", final: true })),
  ];
}

/** The draft a final copy was made from, by its title ("Script v3 (final)" of "Script v3"). */
export function finalOf(
  draft: StudioArtifact,
  versions: readonly ScriptVersion[],
): ScriptVersion | undefined {
  return versions.find(
    (version) => version.final && version.artifact.title === `${draft.title} (final)`,
  );
}
