import {
  type ExtractResearchPostsResponse,
  RESEARCH_SCAN_LIMITS,
  type ResearchPost,
} from "@loomcast/contracts";
import { canExtract } from "./format";

// What a bulk extraction may hold and what it says when the server answers.

/** Posts one request may name. */
export const EXTRACT_MAX = RESEARCH_SCAN_LIMITS.extractPerRequest;

/** The posts of `ids` that can be extracted now, in the order shown, at most `EXTRACT_MAX`. */
export function extractable(posts: readonly ResearchPost[], ids: ReadonlySet<string>): string[] {
  return posts
    .filter((post) => ids.has(post.id) && canExtract(post))
    .slice(0, EXTRACT_MAX)
    .map((post) => post.id);
}

/**
 * The selection after "select all": the first `EXTRACT_MAX` extractable posts shown, keeping
 * what was picked before as long as it fits.
 */
export function selectAll(posts: readonly ResearchPost[], picked: ReadonlySet<string>): string[] {
  const kept = posts.filter((post) => picked.has(post.id) && canExtract(post)).map((p) => p.id);
  const more = posts.filter((post) => !picked.has(post.id) && canExtract(post)).map((p) => p.id);
  return [...kept, ...more].slice(0, EXTRACT_MAX);
}

type Outcome = ExtractResearchPostsResponse["results"][number]["outcome"];

const OUTCOME_WORDS: Record<Outcome, (count: number) => string> = {
  queued: (n) => `${n} queued`,
  reused: (n) => `${n} already ${n === 1 ? "runs" : "run"}`,
  already_done: (n) => `${n} already ${n === 1 ? "has" : "have"} a breakdown`,
  skipped: (n) => `${n} skipped (not a video)`,
};

/** "3 queued · 1 already runs · 2 skipped (not a video)", in the order of the outcomes. */
export function outcomeSummary(results: ExtractResearchPostsResponse["results"]): string {
  const counts = new Map<Outcome, number>();
  for (const result of results) counts.set(result.outcome, (counts.get(result.outcome) ?? 0) + 1);
  return (["queued", "reused", "already_done", "skipped"] as const)
    .filter((outcome) => counts.has(outcome))
    .map((outcome) => OUTCOME_WORDS[outcome](counts.get(outcome) ?? 0))
    .join(" · ");
}

/** Whether nothing new was queued, so the toast is information rather than success. */
export function queuedNothing(results: ExtractResearchPostsResponse["results"]): boolean {
  return !results.some((result) => result.outcome === "queued");
}
