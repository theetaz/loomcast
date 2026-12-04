import type { SkillDraftStatus } from "@loomcast/contracts";
import type { StatusTone } from "@loomcast/ui/components/StatusPill";

/** What each status is called in a list and on the review page. */
export const SKILL_DRAFT_STATUS_LABELS: Record<SkillDraftStatus, string> = {
  drafting: "Drafting",
  ready: "Ready to review",
  failed: "Failed",
  published: "Published",
  discarded: "Discarded",
};

/**
 * Status colours, as elsewhere: violet is being produced, amber waits for a person, red failed,
 * green is done and gray is put away.
 */
export const SKILL_DRAFT_STATUS_TONES: Record<SkillDraftStatus, StatusTone> = {
  drafting: "violet",
  ready: "amber",
  failed: "red",
  published: "green",
  discarded: "gray",
};

/** The list's status filter: `live` is every draft but discarded ones (the API's default). */
export const SKILL_DRAFT_FILTERS = [
  "live",
  "drafting",
  "ready",
  "failed",
  "published",
  "discarded",
] as const;
export type SkillDraftFilter = (typeof SKILL_DRAFT_FILTERS)[number];

export const SKILL_DRAFT_FILTER_LABELS: Record<SkillDraftFilter, string> = {
  live: "All but discarded",
  ...SKILL_DRAFT_STATUS_LABELS,
};

/** "14 KB", "512 B": the size of a draft's files, as the Checks card counts them. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

export function fileCount(count: number): string {
  return `${count} ${count === 1 ? "file" : "files"}`;
}

/** Studio > Skills > Drafts. */
export function skillDraftsPath(workspaceSlug: string): string {
  return `/w/${workspaceSlug}/studio/skills/drafts`;
}

/** A draft's review page. */
export function skillDraftPath(workspaceSlug: string, draftId: string): string {
  return `${skillDraftsPath(workspaceSlug)}/${draftId}`;
}

/**
 * The address that opens "Create a skill from this analysis" for a project, over the Drafts list.
 * `runId` names the analysis (or its eye review) to learn from; without it the newest reviewed
 * analysis is chosen.
 */
export function newSkillDraftHref(
  workspaceSlug: string,
  projectId: string,
  runId?: string | null,
): string {
  const search = new URLSearchParams({ project: projectId });
  if (runId) search.set("run", runId);
  return `${skillDraftsPath(workspaceSlug)}?${search.toString()}`;
}
