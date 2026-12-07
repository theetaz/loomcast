import type { ResearchLengthBucket } from "@loomcast/contracts";

// Addresses of the Research area. The posts list and the post page belong to the posts workstream
// and join the route tree with it; their addresses are fixed by the spec (5a), so the rest of
// Research links to them by path.

/** The tabs of Research, in their order; Research opens on Ideas. Patterns arrives with the graph. */
export const RESEARCH_TABS = ["ideas", "landscape", "pages", "posts", "activity"] as const;
export type ResearchTab = (typeof RESEARCH_TABS)[number];

function query(search: Readonly<Record<string, string | number | boolean | undefined>> = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** `/w/<workspace>/research` (Ideas), or one of its other tabs. */
export function researchTabPath(workspace: string, tab: ResearchTab): string {
  return tab === "ideas" ? `/w/${workspace}/research` : `/w/${workspace}/research/${tab}`;
}

/** A page's profile; `legacyScan` opens an old competitor scan beside it. */
export function researchPagePath(
  workspace: string,
  pageId: string,
  search: { legacyScan?: string } = {},
): string {
  return `/w/${workspace}/research/pages/${pageId}${query(search)}`;
}

/** The posts list, optionally filtered, such as one page's posts (`PostsSearch`'s names). */
export function researchPostsPath(
  workspace: string,
  search: {
    pageId?: string;
    extracted?: "yes" | "no";
    outlier?: number;
    length?: ResearchLengthBucket;
  } = {},
): string {
  return `/w/${workspace}/research/posts${query(search)}`;
}

/** One post's "what we know" page. */
export function researchPostPath(workspace: string, postId: string): string {
  return `/w/${workspace}/research/posts/${postId}`;
}

/** A knowledge entry, such as a page report. */
export function kbEntryPath(workspace: string, entryId: string): string {
  return `/w/${workspace}/kb/${entryId}`;
}
