import {
  NICHE_LIMITS,
  type PutWorkspaceNicheRequest,
  type WorkspaceNiche,
} from "@loomcast/contracts";

// The niche form's rules, kept apart from the form so they read in one place and test without
// rendering: lists are typed as text separated by commas or new lines.

/** A list field of the niche: keywords, topics or exclusions. */
export type NicheListField = "keywords" | "topics" | "exclusions";

export const NICHE_LIST_LIMITS: Record<NicheListField, { max: number; each: number }> = {
  keywords: { max: NICHE_LIMITS.keywords, each: NICHE_LIMITS.keyword },
  topics: { max: NICHE_LIMITS.topics, each: NICHE_LIMITS.topic },
  exclusions: { max: NICHE_LIMITS.exclusions, each: NICHE_LIMITS.exclusion },
};

/** The words of a list field: split at commas and new lines, trimmed, empty ones dropped. */
export function splitWords(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0);
}

/** What is wrong with a list, or null when it can be saved. */
export function wordsError(field: NicheListField, words: readonly string[]): string | null {
  const { max, each } = NICHE_LIST_LIMITS[field];
  if (words.length > max) return `Keep it to ${max}; this has ${words.length}.`;
  const long = words.find((word) => word.length > each);
  if (long) return `"${long.slice(0, 24)}…" is longer than ${each} characters.`;
  const seen = new Set<string>();
  for (const word of words) {
    const key = word.toLowerCase();
    if (seen.has(key)) return `"${word}" is in the list twice.`;
    seen.add(key);
  }
  return null;
}

/** The form's text fields. */
export interface NicheDraft {
  statement: string;
  keywords: string;
  topics: string;
  audience: string;
  exclusions: string;
}

export function draftOf(niche: WorkspaceNiche | undefined): NicheDraft {
  return {
    statement: niche?.statement ?? "",
    keywords: niche?.keywords.join(", ") ?? "",
    topics: niche?.topics.join(", ") ?? "",
    audience: niche?.audience ?? "",
    exclusions: niche?.exclusions.join(", ") ?? "",
  };
}

/** The request body of a draft; empty text is null. */
export function requestOf(draft: NicheDraft): PutWorkspaceNicheRequest {
  return {
    statement: draft.statement.trim() || null,
    keywords: splitWords(draft.keywords),
    topics: splitWords(draft.topics),
    audience: draft.audience.trim() || null,
    exclusions: splitWords(draft.exclusions),
  };
}

/** Whether the workspace has named anything of its niche yet. */
export function hasNiche(niche: WorkspaceNiche): boolean {
  return niche.statement !== null || niche.topics.length > 0 || niche.keywords.length > 0;
}

/** "Niche: 3D explainers of how machines work · topics: engines, aircraft". */
export function nicheSummary(niche: WorkspaceNiche): string {
  const parts = [
    niche.statement,
    niche.topics.length > 0 ? `topics: ${niche.topics.join(", ")}` : null,
  ].filter((part): part is string => part !== null && part.length > 0);
  if (parts.length === 0 && niche.keywords.length > 0) {
    parts.push(`keywords: ${niche.keywords.join(", ")}`);
  }
  return `Niche: ${parts.join(" · ")}`;
}
