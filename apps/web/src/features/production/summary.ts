import type { ContentProgress, ProgressStepKey } from "@loomcast/contracts";

// The production summary on the Overview: the board's ten steps folded into a few groups that read
// at a glance, and the items being made right now.

export const SUMMARY_GROUPS = [
  { key: "ideas", label: "Ideas", steps: ["idea", "research"] },
  { key: "writing", label: "Writing", steps: ["script"] },
  { key: "building", label: "Building", steps: ["voice", "visuals", "render"] },
  { key: "checks", label: "Checks", steps: ["checks"] },
  { key: "ready", label: "Ready", steps: ["ready"] },
  { key: "scheduled", label: "Scheduled", steps: ["scheduled"] },
] as const satisfies readonly { key: string; label: string; steps: readonly ProgressStepKey[] }[];

export type SummaryGroupKey = (typeof SUMMARY_GROUPS)[number]["key"];

export interface SummaryGroup {
  key: SummaryGroupKey;
  label: string;
  count: number;
}

/** Items still on the board: not archived and not published yet. */
export function openProgress(items: readonly ContentProgress[]): ContentProgress[] {
  return items.filter((item) => item.itemState !== "archived" && item.stage !== "published");
}

/** How many open items sit in each group, in board order. */
export function summaryGroups(items: readonly ContentProgress[]): SummaryGroup[] {
  return SUMMARY_GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    count: items.filter((item) => (group.steps as readonly ProgressStepKey[]).includes(item.stage))
      .length,
  }));
}

const MAKING: ReadonlySet<ProgressStepKey> = new Set([
  "script",
  "voice",
  "visuals",
  "render",
  "checks",
]);

/**
 * The items being made: failed first, then running, then the rest of the making steps, each by
 * the latest report.
 */
export function inProduction(items: readonly ContentProgress[], limit = 3): ContentProgress[] {
  const rank = (item: ContentProgress) =>
    item.health === "failed" ? 0 : item.health === "active" ? 1 : 2;
  return items
    .filter(
      (item) => item.health === "failed" || item.health === "active" || MAKING.has(item.stage),
    )
    .sort((a, b) => rank(a) - rank(b) || b.reportedAt.localeCompare(a.reportedAt))
    .slice(0, limit);
}
