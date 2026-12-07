import type {
  ResearchIdea,
  ResearchIdeaRun,
  ResearchIdeaSourceReport,
  ResearchIdeaStatus,
  ResearchIdeaType,
} from "@loomcast/contracts";
import type { StatusTone } from "@loomcast/ui/components/StatusPill";
import { formatCount } from "../format";

// Words of Research > Ideas: the kinds, statuses and run states in words, and the short lines a
// card and the run strip read.

export const IDEA_TYPE_LABELS: Record<ResearchIdeaType, string> = {
  proven: "Proven",
  trending: "Trending",
  both: "Proven + trending",
};

/** What each kind means, for the badge's title and the filter's help. */
export const IDEA_TYPE_HELP: Record<ResearchIdeaType, string> = {
  proven: "Several tracked pages broke out with this topic in the window.",
  trending: "People are talking about it now on Reddit or Hacker News.",
  both: "Proven on tracked pages and trending now.",
};

/** Badge classes per kind: proven reads green, trending amber, both violet. */
export const IDEA_TYPE_CLASS: Record<ResearchIdeaType, string> = {
  proven: "bg-status-green/14 text-foreground before:bg-status-green",
  trending: "bg-status-amber/16 text-foreground before:bg-status-amber",
  both: "bg-status-violet/14 text-foreground before:bg-status-violet",
};

export const IDEA_STATUS: Record<ResearchIdeaStatus, { label: string; tone: StatusTone }> = {
  new: { label: "New", tone: "blue" },
  shortlisted: { label: "Shortlisted", tone: "amber" },
  dismissed: { label: "Dismissed", tone: "gray" },
  made: { label: "In Studio", tone: "green" },
};

/** "Today", "Yesterday", or "Mon 1 Dec" for a `YYYY-MM-DD` day. */
export function dayLabel(day: string, today: string): string {
  if (day === today) return "Today";
  const yesterday = new Date(`${today}T00:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  if (day === yesterday.toISOString().slice(0, 10)) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The numbers line of a card: "7 pages · 26M views · best 236×". */
export function ideaNumbers(idea: Pick<ResearchIdea, "stats">): string[] {
  const { stats } = idea;
  const parts: string[] = [];
  if (stats.posts > 0) {
    parts.push(`${stats.pages} ${stats.pages === 1 ? "page" : "pages"}`);
    parts.push(`${formatCount(stats.views)} views`);
    if (stats.bestOutlier !== null) parts.push(`best ${Math.round(stats.bestOutlier)}×`);
  }
  if (stats.threads > 0) {
    parts.push(`${stats.threads} ${stats.threads === 1 ? "thread" : "threads"}`);
    if (stats.bestPerHour !== null) parts.push(`${formatCount(Math.round(stats.bestPerHour))}/h`);
  }
  return parts;
}

/** "First seen today", "Trending 3 days (since 2 Dec)". */
export function trendLine(idea: Pick<ResearchIdea, "firstSeenOn" | "daysTrending" | "day">) {
  if (idea.daysTrending > 1) {
    return `${idea.daysTrending} days in a row`;
  }
  return idea.firstSeenOn === idea.day ? "New today" : `First seen ${idea.firstSeenOn}`;
}

/** One source of a run in words: "Hacker News 120 read, 3 kept", or why it failed. */
export function sourceLine(name: string, report: ResearchIdeaSourceReport | null): string | null {
  if (report === null) return null;
  if (!report.ok && report.read === 0) return `${name}: ${report.error ?? "failed"}`;
  return `${name} ${formatCount(report.read)} read, ${report.kept} kept`;
}

/** The run's state in words for the strip. */
export function runStateLabel(run: ResearchIdeaRun | null): string {
  if (run === null) return "Not run yet";
  switch (run.status) {
    case "collecting":
      return "Collecting today's evidence…";
    case "ranked":
      return "Ranked by the rules";
    case "refining":
      return "Ranked by the rules; refinement waits for a studio Mac";
    case "done":
      return run.method === "model" ? "Ranked and refined on a studio Mac" : "Ranked by the rules";
    case "failed":
      return run.error ?? "The run failed";
  }
}
