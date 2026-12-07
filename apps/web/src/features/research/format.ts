import type {
  ResearchAccountSource,
  ResearchListSource,
  ResearchPage,
  ResearchPageRef,
  ResearchPlatform,
  ResearchRefreshCadence,
  ResearchScanStatus,
} from "@loomcast/contracts";
import type { StatusTone } from "@loomcast/ui/components/StatusPill";
import { formatCount, formatFullCount, NO_VALUE } from "@/features/analytics/format";
import { formatDateTime } from "@/lib/format";

// Words, numbers and colours every Research screen shares: platform names and colours, relevance
// on its 0 to 100 scale, the outlier multiple, who listed a page and how often it is refreshed.

export { formatCount, formatFullCount, NO_VALUE };

export const RESEARCH_PLATFORM_LABELS: Record<ResearchPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  facebook: "Facebook",
  threads: "Threads",
  x: "X",
};

/**
 * Each platform keeps one colour on every Research screen (the map, legends, avatars), so the
 * colour follows the platform. Threads and X share a brand colour, so they take two status hues.
 * Full class names, so Tailwind finds them.
 */
export const RESEARCH_PLATFORM_BG: Record<ResearchPlatform, string> = {
  instagram: "bg-channel-instagram",
  tiktok: "bg-status-green",
  youtube: "bg-ember",
  facebook: "bg-channel-facebook",
  threads: "bg-status-violet",
  x: "bg-status-amber",
};

/** The same colours as SVG fills, for the map's bubbles. */
export const RESEARCH_PLATFORM_FILL: Record<ResearchPlatform, string> = {
  instagram: "fill-channel-instagram",
  tiktok: "fill-status-green",
  youtube: "fill-ember",
  facebook: "fill-channel-facebook",
  threads: "fill-status-violet",
  x: "fill-status-amber",
};

/** `@handle`, as every row and title names a page. */
export function pageName(page: Pick<ResearchPageRef, "handle">): string {
  return `@${page.handle}`;
}

/** `@handle (TikTok)`, for accessible names where the platform tells two pages apart. */
export function pageLabel(page: Pick<ResearchPageRef, "handle" | "platform">): string {
  return `${pageName(page)} (${RESEARCH_PLATFORM_LABELS[page.platform]})`;
}

/** Relevance on the 0 to 100 scale people read: `0.914` is `91`. */
export function formatRelevance(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_VALUE;
  return String(Math.round(value * 100));
}

const multiple = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** An outlier score as a multiple of the page's median: `47×`, `9.4×`, `0.8×`. */
export function formatOutlier(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_VALUE;
  return `${value >= 10 ? Math.round(value) : multiple.format(value)}×`;
}

const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** Posts a week with one decimal: `4.2`. */
export function formatPerWeek(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_VALUE;
  return decimal.format(value);
}

/** A share as a whole percentage: `0.234` is `23%`. */
export function formatShare(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_VALUE;
  return `${Math.round(value * 100)}%`;
}

export const CADENCE_LABELS: Record<ResearchRefreshCadence, string> = {
  daily: "Daily",
  weekly: "Weekly",
  manual: "Manual",
};

/** The Refresh column: the cadence, or "Paused" and "Archived" when the page is not refreshed. */
export function refreshLabel(page: Pick<ResearchPage, "status" | "refreshCadence">): string {
  if (page.status === "paused") return "Paused";
  if (page.status === "archived") return "Archived";
  if (page.status === "suggested") return "Not tracked";
  return CADENCE_LABELS[page.refreshCadence];
}

const LIST_SOURCE_LABELS: Record<ResearchListSource, string> = {
  official_api: "Official API",
  agent: "Studio Mac",
  manual: "Manual",
};

/** Who listed the page last: "Official API", the Mac's name ("Mac mini"), or "Manual". */
export function listSourceLabel(
  page: Pick<ResearchPage, "listSource" | "lastListedDevice">,
): string | null {
  if (page.listSource === null) return null;
  if (page.listSource === "agent" && page.lastListedDevice) return page.lastListedDevice.name;
  return LIST_SOURCE_LABELS[page.listSource];
}

export const SCAN_STATUS: Record<ResearchScanStatus, { label: string; tone: StatusTone }> = {
  listing: { label: "Listing", tone: "violet" },
  extracting: { label: "Extracting", tone: "violet" },
  reporting: { label: "Writing report", tone: "violet" },
  done: { label: "Done", tone: "green" },
  partial: { label: "Partly done", tone: "amber" },
  failed: { label: "Failed", tone: "red" },
  cancelled: { label: "Cancelled", tone: "gray" },
};

/** Where a page came from, for the Pages table's Source column. */
export const RESEARCH_SOURCE_LABELS: Record<ResearchAccountSource, string> = {
  manual: "Added",
  tracked: "Followed",
  discovered: "Discovered",
  imported: "Imported",
  studio: "Studio",
  competitor: "Competitor",
  ideas: "Ideas",
};

const SOURCE_DETAIL: Record<ResearchAccountSource, string> = {
  manual: "Added by hand",
  tracked: "Followed before sources were recorded",
  discovered: "Found through another page's posts",
  imported: "Imported with cm research push",
  studio: "Suggested by a studio analysis",
  competitor: "Followed as a competitor",
  ideas: "Added from Ideas",
};

/** The Source column's tooltip: how the page came, who added it and when. */
export function sourceDetail(page: Pick<ResearchPage, "source" | "addedBy" | "createdAt">): string {
  const when = formatDateTime(page.createdAt);
  const who = page.addedBy ? ` by ${page.addedBy.name}` : "";
  return `${SOURCE_DETAIL[page.source]}${who}, ${when}`;
}

/** `1 post`, `3 posts`. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${formatFullCount(count)} ${count === 1 ? one : many}`;
}
