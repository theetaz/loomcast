import {
  RESEARCH_BREAKOUT_OUTLIER,
  type ResearchLengthBucket,
  type ResearchPlatform,
  type ResearchPost,
  type ResearchPostKind,
} from "@loomcast/contracts";
import type { StatusTone } from "@loomcast/ui/components/StatusPill";
import { formatCount, NO_VALUE } from "@/features/analytics/format";

// The words and numbers of research posts: platform and kind names, lengths, outliers and what
// an extraction's state is called on a row. Kept apart from the screens so they test alone.

export { formatCount, NO_VALUE };

export const RESEARCH_PLATFORM_LABELS: Record<ResearchPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  facebook: "Facebook",
  threads: "Threads",
  x: "X",
};

export const POST_KIND_LABELS: Record<ResearchPostKind, string> = {
  reel: "Reel",
  short: "Short",
  video: "Video",
  image: "Image",
  carousel: "Carousel",
  text: "Text",
};

export const LENGTH_BUCKET_LABELS: Record<ResearchLengthBucket, string> = {
  under_15s: "Under 15 s",
  "15_30s": "15 to 30 s",
  "30_60s": "30 to 60 s",
  "60_180s": "1 to 3 min",
  over_180s: "Over 3 min",
};

/** The length bucket of "Formats and length" a post falls in; null without a length. */
export function lengthBucket(seconds: number | null): ResearchLengthBucket | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  if (seconds < 15) return "under_15s";
  if (seconds < 30) return "15_30s";
  if (seconds < 60) return "30_60s";
  if (seconds <= 180) return "60_180s";
  return "over_180s";
}

/** A length as a clock: `0:09`, `1:11`, `1:02:05`. */
export function formatLength(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return NO_VALUE;
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** A time inside a post, to the tenth under ten seconds: `2.6 s`, `0:44`. */
export function formatAt(seconds: number): string {
  return seconds < 10 ? `${(Math.round(seconds * 10) / 10).toFixed(1)} s` : formatLength(seconds);
}

/** `47×`, `7.1×`; an em dash without a score. */
export function formatOutlier(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) return NO_VALUE;
  return score >= 10 ? `${Math.round(score)}×` : `${(Math.round(score * 10) / 10).toFixed(1)}×`;
}

/** At least `RESEARCH_BREAKOUT_OUTLIER` times the page's usual: a breakout. */
export function isBreakout(post: Pick<ResearchPost, "outlierScore">): boolean {
  return post.outlierScore !== null && post.outlierScore >= RESEARCH_BREAKOUT_OUTLIER;
}

/** What a post is called on a row: its caption's first line, its hook, or its id. */
export function postTitle(
  post: Pick<ResearchPost, "caption" | "hook" | "externalId" | "platform">,
): string {
  const line = (post.caption ?? "").split("\n").find((part) => part.trim() !== "");
  const text = line?.trim() || post.hook?.trim();
  if (text) return text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text;
  return `${RESEARCH_PLATFORM_LABELS[post.platform]} post ${post.externalId}`;
}

/** Whether the post's link no longer opens without a login. */
export function isUnavailable(post: Pick<ResearchPost, "availability">): boolean {
  return post.availability !== "ok";
}

/** Whether an extraction can be asked for: video posts only, and not while one is under way. */
export function canExtract(
  post: Pick<ResearchPost, "kind" | "extractStatus" | "availability">,
): boolean {
  if (post.kind === "image" || post.kind === "text" || post.extractStatus === "skipped") {
    return false;
  }
  if (post.availability !== "ok") return false;
  return post.extractStatus !== "queued" && post.extractStatus !== "running";
}

export interface ExtractState {
  label: string;
  tone: StatusTone;
}

/**
 * The extraction column of a row: "Breakdown" when we know how it was made, "Listed only" before
 * any extraction, "Login needed" when the platform walls the post.
 */
export function extractState(
  post: Pick<ResearchPost, "extractStatus" | "extractError" | "availability">,
): ExtractState {
  switch (post.extractStatus) {
    case "done":
      return { label: "Breakdown", tone: "green" };
    case "queued":
      return { label: "Queued", tone: "blue" };
    case "running":
      return { label: "Extracting", tone: "violet" };
    case "skipped":
      return { label: "Not a video", tone: "gray" };
    case "failed":
      return post.extractError?.code === "login_required"
        ? { label: "Login needed", tone: "amber" }
        : { label: "Failed", tone: "red" };
    default:
      return post.availability === "ok"
        ? { label: "Listed only", tone: "gray" }
        : { label: "Removed", tone: "gray" };
  }
}

/** `@handle` for TikTok, Instagram, Threads, X and YouTube; Facebook pages go by their name. */
export function handleText(handle: string, platform: ResearchPlatform): string {
  return platform === "facebook" ? handle : `@${handle}`;
}

/** A count of something: `1 post`, `12 posts`. */
export function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
}
