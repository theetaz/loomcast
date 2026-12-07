import type { ResearchMediaUsage, ResearchUsage } from "@loomcast/contracts";
import { formatBytes } from "@/features/studio-projects/format";

// Research's budgets in words: "Extractions today 38 of 150", "Frames 0.7 of 2 GB", and what an
// exhausted budget means for new work.

const GiB = 1024 ** 3;
const gigabytes = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** "0.7 of 2 GB", in gigabytes from 0.1 GB, else in the bytes' own unit. */
export function framesText(used: number, budget: number): string {
  if (budget >= GiB && used >= GiB / 10) {
    return `${gigabytes.format(used / GiB)} of ${gigabytes.format(budget / GiB)} GB`;
  }
  return `${formatBytes(used)} of ${formatBytes(budget)}`;
}

export interface UsageMeter {
  key: "listings" | "extractions" | "frames" | "pages";
  label: string;
  used: number;
  limit: number;
  text: string;
  /** At or over the limit. */
  full: boolean;
}

/** The four meters, in the order the card shows them. */
export function usageMeters(usage: ResearchUsage): UsageMeter[] {
  const meter = (
    key: UsageMeter["key"],
    label: string,
    used: number,
    limit: number,
    text = `${used} of ${limit}`,
  ): UsageMeter => ({ key, label, used, limit, text, full: used >= limit });
  return [
    meter("listings", "Listings today", usage.listingsToday, usage.limits.listingsPerDay),
    meter(
      "extractions",
      "Extractions today",
      usage.extractionsToday,
      usage.limits.extractionsPerDay,
    ),
    meter(
      "frames",
      "Frames",
      usage.framesBytes,
      usage.limits.framesBytes,
      framesText(usage.framesBytes, usage.limits.framesBytes),
    ),
    meter("pages", "Pages", usage.pages, usage.limits.pagesPerWorkspace),
  ];
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * What an exhausted budget means, one sentence each: daily caps make new tasks wait until the
 * reset; a full frames budget refuses new sprites but keeps covers. Empty when nothing is full.
 */
export function overBudgetLines(usage: ResearchUsage): string[] {
  const resets = clock.format(new Date(usage.resetsAt));
  const lines: string[] = [];
  if (usage.listingsToday >= usage.limits.listingsPerDay) {
    lines.push(
      `Today's listings are used up (${usage.listingsToday} of ${usage.limits.listingsPerDay}). New ones wait until ${resets}.`,
    );
  }
  if (usage.extractionsToday >= usage.limits.extractionsPerDay) {
    lines.push(
      `Today's extractions are used up (${usage.extractionsToday} of ${usage.limits.extractionsPerDay}). New ones wait until ${resets}.`,
    );
  }
  if (usage.framesBytes >= usage.limits.framesBytes) {
    lines.push(
      `Frames are over their budget (${framesText(usage.framesBytes, usage.limits.framesBytes)}): new keyframe sprites are refused; covers are still kept.`,
    );
  }
  return lines;
}

/** "Every hour, for posts of the last 30 days", or that it is off. */
export function metricsText(usage: Pick<ResearchUsage, "metrics">): string {
  const { refreshMinutes, windowDays } = usage.metrics;
  if (refreshMinutes === 0) return "Off: numbers are read again only with each page's refresh.";
  const every =
    refreshMinutes === 60
      ? "every hour"
      : refreshMinutes % 60 === 0
        ? `every ${refreshMinutes / 60} hours`
        : `every ${refreshMinutes} minutes`;
  return `Views and likes of posts from the last ${windowDays} days are read again ${every}, within the listings budget.`;
}

/** "120 stored, 14 to fetch, 3 unavailable · 8 profile pictures". */
export function mediaText(media: ResearchMediaUsage): string {
  const all = media.thumbnailsStored + media.thumbnailsPending + media.thumbnailsMissing;
  if (all === 0 && media.avatarsStored === 0) {
    return "Thumbnails and profile pictures are kept in your storage once posts are listed.";
  }
  const parts = [
    `${media.thumbnailsStored.toLocaleString("en")} of ${all.toLocaleString("en")} stored`,
  ];
  if (media.thumbnailsPending > 0)
    parts.push(`${media.thumbnailsPending.toLocaleString("en")} to fetch`);
  if (media.thumbnailsMissing > 0) {
    parts.push(`${media.thumbnailsMissing.toLocaleString("en")} unavailable`);
  }
  const pictures = `${media.avatarsStored.toLocaleString("en")} profile ${media.avatarsStored === 1 ? "picture" : "pictures"}`;
  return `${parts.join(", ")} · ${pictures} · ${formatBytes(media.bytes)}`;
}
