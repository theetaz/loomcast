import {
  type AddResearchPageLineSchema,
  parseResearchProfile,
  RESEARCH_SCAN_LIMITS,
  type ResearchPlatform,
  type ResearchProfile,
} from "@loomcast/contracts";
import type { z } from "zod";
import { isApiError } from "@/lib/api";
import { RESEARCH_PLATFORM_LABELS } from "../format";

// "Add page" reads several lines at once: each a profile link, or a handle with the platform
// picked beside the box. These rules live apart from the dialog so they test without rendering.

/** Platforms in the order the platform select offers them. */
export const ADD_PAGE_PLATFORMS: readonly ResearchPlatform[] = [
  "instagram",
  "facebook",
  "threads",
  "tiktok",
  "youtube",
  "x",
];

export interface AddLine {
  /** 1-based, as people count lines. */
  line: number;
  input: string;
  profile: ResearchProfile | null;
  /** Why the line can't be added; null when it can. */
  problem: string | null;
  /** The request line: the platform goes along only for a handle. */
  request: z.input<typeof AddResearchPageLineSchema>;
}

/** Whether `input` is a handle (needs a platform) rather than a link: `@name`, or no slash. */
function looksLikeHandle(input: string): boolean {
  return input.startsWith("@") || !input.includes("/");
}

/** The non-empty lines of `text`, each read as a profile. */
export function readAddLines(text: string, platform: ResearchPlatform | null): AddLine[] {
  const seen = new Map<string, number>();
  return text
    .split(/\r?\n/)
    .map((raw, index) => ({ line: index + 1, input: raw.trim() }))
    .filter((entry) => entry.input.length > 0)
    .map(({ line, input }) => {
      const linked = parseResearchProfile(input);
      const handle = linked === null && looksLikeHandle(input);
      const profile = linked ?? (handle && platform ? parseResearchProfile(input, platform) : null);
      let problem: string | null = null;
      if (profile === null) {
        problem = handle
          ? platform
            ? `"${input}" isn't a handle ${RESEARCH_PLATFORM_LABELS[platform]} allows.`
            : "Pick the platform for a handle."
          : "Paste a profile link or an @handle.";
      } else {
        const key = `${profile.platform}:${profile.handle}`;
        const first = seen.get(key);
        if (first !== undefined) problem = `Same page as line ${first}.`;
        else seen.set(key, line);
      }
      const request = linked === null && platform && handle ? { input, platform } : { input };
      return { line, input, profile, problem, request };
    });
}

/** What stops the lines from being sent as a whole, or null when they can be. */
export function addLinesError(lines: readonly AddLine[]): string | null {
  if (lines.length === 0) return "Paste at least one link or @handle.";
  if (lines.length > RESEARCH_SCAN_LIMITS.addPagesPerRequest) {
    return `Add at most ${RESEARCH_SCAN_LIMITS.addPagesPerRequest} pages at once; this has ${lines.length}.`;
  }
  const bad = lines.filter((entry) => entry.problem !== null);
  if (bad.length === 1) return `Line ${bad[0]?.line}: ${bad[0]?.problem}`;
  if (bad.length > 1) return `${bad.length} lines can't be added. Fix the marked lines.`;
  return null;
}

/**
 * The line a server refusal names: `400` with the path `pages.<i>.input`, or `409 duplicate`
 * with `details.index`. Null when it names none.
 */
export function refusedLine(error: unknown, lines: readonly AddLine[]): AddLine | null {
  if (!isApiError(error)) return null;
  let index: number | null = null;
  if (error.status === 400 && Array.isArray(error.details)) {
    const path = (error.details[0] as { path?: unknown } | undefined)?.path;
    const match = typeof path === "string" ? /^pages\.(\d+)/.exec(path) : null;
    if (match) index = Number(match[1]);
  }
  if (error.status === 409 && error.details && typeof error.details === "object") {
    const details = error.details as { reason?: unknown; index?: unknown };
    if (details.reason === "duplicate" && typeof details.index === "number") index = details.index;
  }
  return index === null ? null : (lines[index] ?? null);
}
