import {
  isUsableSkillOutput,
  PROGRESS_STEP_LABELS,
  SKILL_OUTPUT_GROUPS,
  type SkillCatalogEntry,
  type SkillOutputGroup,
  type SkillOutputType,
  skillOutputGroup,
} from "@loomcast/contracts";

// What the Skills catalogue shows and how it filters, kept apart from the page so it can be tested
// without rendering.

/** The group chips, in order. `undeclared` lists the skills without `produces`. */
export const SKILL_GROUP_FILTERS = [
  "all",
  "posts",
  "parts",
  "findings",
  "operations",
  "undeclared",
] as const;
export type SkillGroupFilter = (typeof SKILL_GROUP_FILTERS)[number];

export const SKILL_GROUP_LABELS: Record<SkillGroupFilter, string> = {
  all: "All",
  posts: "Posts",
  parts: "Parts",
  findings: "Findings",
  operations: "Operations",
  undeclared: "Not declared",
};

/** What each output type is called on a card's type line and in the type chips. */
export const SKILL_OUTPUT_LABELS: Record<SkillOutputType, string> = {
  reel: "Reel",
  video: "Video",
  carousel: "Carousel",
  image: "Photo",
  story: "Story",
  text: "Text",
  script: "Script",
  voiceover: "Voiceover",
  audio: "Audio",
  analysis: "Analysis",
  research: "Research",
  ideas: "Ideas",
  publishing: "Publishing",
  setup: "Setup",
  automation: "Automation",
  router: "Router",
};

/**
 * Which skills the catalogue lists. In a workspace: `here` is that workspace's skills and the
 * shared ones (the default), `all` every skill, `vendor` the vendors' skills alone. Outside a
 * workspace `here` is not offered.
 */
export const SKILL_SCOPE_FILTERS = ["here", "all", "vendor"] as const;
export type SkillScopeFilter = (typeof SKILL_SCOPE_FILTERS)[number];

export const SKILL_SCOPE_LABELS: Record<SkillScopeFilter, string> = {
  here: "This workspace + shared",
  all: "All workspaces",
  vendor: "Vendor",
};

export interface SkillFilter {
  group: SkillGroupFilter;
  /** An exact output type inside the chosen group, or null for the whole group. */
  type: SkillOutputType | null;
  q: string;
  scope: SkillScopeFilter;
  /** Only skills this workspace's reports named. */
  usedHere: boolean;
}

export const DEFAULT_SKILL_FILTER: SkillFilter = {
  group: "all",
  type: null,
  q: "",
  scope: "here",
  usedHere: false,
};

/** The output group a skill belongs to, or `undeclared` without `produces`. */
export function groupOf(
  entry: Pick<SkillCatalogEntry, "produces">,
): SkillOutputGroup | "undeclared" {
  return entry.produces ? skillOutputGroup(entry.produces.type) : "undeclared";
}

/** The exact types of a group, for the second row of chips. */
export function typesOfGroup(group: SkillGroupFilter): readonly SkillOutputType[] {
  return group === "all" || group === "undeclared" ? [] : SKILL_OUTPUT_GROUPS[group];
}

/**
 * "Custom" skills: the workspace skills (named after a workspace's slug). The built-in studio pack
 * is not part of the catalogue answer, so a shared skill is never labelled Custom here.
 */
export function isCustomSkill(entry: Pick<SkillCatalogEntry, "scope">): boolean {
  return entry.scope === "workspace";
}

/** Whether a skill offers Use: every skill but routers and automations. */
export function isUsableSkill(entry: Pick<SkillCatalogEntry, "produces">): boolean {
  return entry.produces === null || isUsableSkillOutput(entry.produces.type);
}

function inScope(
  entry: Pick<SkillCatalogEntry, "scope" | "workspaceSlug">,
  scope: SkillScopeFilter,
  workspaceSlug: string | null,
): boolean {
  if (scope === "vendor") return entry.scope === "vendor";
  if (scope === "all" || workspaceSlug === null) return true;
  return entry.scope === "shared" || entry.workspaceSlug === workspaceSlug;
}

function matchesText(entry: SkillCatalogEntry, q: string): boolean {
  const query = q.trim().toLowerCase();
  if (!query) return true;
  return [entry.name, entry.description ?? "", entry.produces?.label ?? ""].some((text) =>
    text.toLowerCase().includes(query),
  );
}

/** The skills a filter keeps, except the group chips' own filter. */
function baseFilter(
  entries: readonly SkillCatalogEntry[],
  filter: SkillFilter,
  workspaceSlug: string | null,
): SkillCatalogEntry[] {
  return entries.filter(
    (entry) =>
      inScope(entry, filter.scope, workspaceSlug) &&
      matchesText(entry, filter.q) &&
      (!filter.usedHere || (entry.usage?.items ?? 0) > 0),
  );
}

/** The skills a filter keeps, sorted by name. */
export function filterSkills(
  entries: readonly SkillCatalogEntry[],
  filter: SkillFilter,
  workspaceSlug: string | null,
): SkillCatalogEntry[] {
  return baseFilter(entries, filter, workspaceSlug)
    .filter((entry) => {
      if (filter.group === "all") return true;
      if (groupOf(entry) !== filter.group) return false;
      return filter.type === null || entry.produces?.type === filter.type;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** How many skills each group chip would list, with every other filter applied. */
export function groupCounts(
  entries: readonly SkillCatalogEntry[],
  filter: SkillFilter,
  workspaceSlug: string | null,
): Record<SkillGroupFilter, number> {
  const kept = baseFilter(entries, filter, workspaceSlug);
  const counts = Object.fromEntries(SKILL_GROUP_FILTERS.map((group) => [group, 0])) as Record<
    SkillGroupFilter,
    number
  >;
  counts.all = kept.length;
  for (const entry of kept) counts[groupOf(entry)] += 1;
  return counts;
}

/** A tool id as people say it: `cm.reel.check` is "cm reel check"; engines keep their id. */
export function toolLabel(id: string): string {
  return id.startsWith("cm.") ? id.replaceAll(".", " ") : id;
}

/** The stages a skill covers: one name, or "Research → Scheduled (7)" for a span. */
export function stageSpan(stages: SkillCatalogEntry["stages"]): string | null {
  const first = stages[0];
  const last = stages.at(-1);
  if (first === undefined || last === undefined) return null;
  if (stages.length === 1) return PROGRESS_STEP_LABELS[first];
  return `${PROGRESS_STEP_LABELS[first]} → ${PROGRESS_STEP_LABELS[last]} (${stages.length})`;
}

/** Whether a filter differs from the defaults, so "Clear filters" has something to clear. */
export function isFiltered(filter: SkillFilter, defaultScope: SkillScopeFilter): boolean {
  return (
    filter.group !== "all" ||
    filter.type !== null ||
    filter.q.trim() !== "" ||
    filter.scope !== defaultScope ||
    filter.usedHere
  );
}
