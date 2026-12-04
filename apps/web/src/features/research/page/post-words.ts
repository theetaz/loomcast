import type {
  ExtractResearchPostsResponse,
  ResearchLengthBucket,
  ResearchPost,
  ResearchPostKind,
} from "@loomcast/contracts";

// How a page profile words its posts: kind, length, date, and where extraction stands.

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

/** A format key as a label: `build_ladder` is "Build ladder". */
export function formatKeyLabel(key: string): string {
  if (key in POST_KIND_LABELS) return POST_KIND_LABELS[key as ResearchPostKind];
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words[0]?.toUpperCase() + words.slice(1) : key;
}

/** `1:11`, from seconds; null without a length. */
export function formatLength(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const dayMonth = new Intl.DateTimeFormat("en", { day: "numeric", month: "short" });

/** `12 Nov`, `~12 Nov` when the source only estimated it, null without a date. */
export function formatPostDay(post: Pick<ResearchPost, "postedAt" | "postedAtApprox">) {
  if (!post.postedAt) return null;
  const text = dayMonth.format(Date.parse(post.postedAt));
  return post.postedAtApprox ? `~${text}` : text;
}

export type ExtractState =
  | "breakdown"
  | "listed"
  | "queued"
  | "extracting"
  | "login"
  | "failed"
  | "not_video"
  | "removed";

/** Where a post's extraction stands, in the words of the posts table (spec 5d). */
export function extractState(
  post: Pick<ResearchPost, "extractStatus" | "extractError" | "availability" | "hasIntel">,
): { state: ExtractState; label: string } {
  if (post.availability !== "ok" && post.extractStatus !== "running") {
    return post.hasIntel
      ? { state: "removed", label: "Removed, breakdown kept" }
      : { state: "removed", label: "Removed" };
  }
  switch (post.extractStatus) {
    case "done":
      return { state: "breakdown", label: "Breakdown" };
    case "queued":
      return { state: "queued", label: "Queued" };
    case "running":
      return { state: "extracting", label: "Extracting" };
    case "skipped":
      return { state: "not_video", label: "Not a video" };
    case "failed":
      return post.extractError?.code === "login_required"
        ? { state: "login", label: "Login needed" }
        : { state: "failed", label: "Failed" };
    default:
      return { state: "listed", label: "Listed only" };
  }
}

/** Whether Extract makes sense for the post: a video that has no breakdown and is not on its way. */
export function canExtract(post: ResearchPost): boolean {
  const { state } = extractState(post);
  return state === "listed" || state === "failed" || state === "login";
}

/** "2 queued · 1 already had a breakdown · 1 is not a video". */
export function extractOutcomeText(results: ExtractResearchPostsResponse["results"]): string {
  const count = (outcome: string) => results.filter((result) => result.outcome === outcome).length;
  const queued = count("queued");
  const reused = count("reused");
  const done = count("already_done");
  const skipped = count("skipped");
  return [
    queued ? `${queued} queued` : null,
    reused ? `${reused} already on ${reused === 1 ? "its" : "their"} way` : null,
    done ? `${done} already had a breakdown` : null,
    skipped ? `${skipped} ${skipped === 1 ? "is not a video" : "are not videos"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
