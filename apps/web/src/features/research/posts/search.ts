import {
  IdSchema,
  RESEARCH_BREAKOUT_OUTLIER,
  RESEARCH_LENGTH_BUCKETS,
  RESEARCH_PLATFORMS,
  RESEARCH_POST_KINDS,
  RESEARCH_POST_SORTS,
  type ResearchLengthBucket,
  type ResearchPlatform,
  type ResearchPostKind,
  type ResearchPostsPageQueryInput,
  type ResearchPostsQueryInput,
} from "@loomcast/contracts";
import { z } from "zod";
import { type PageSize, pageParam, sizeParam } from "@/lib/page-search";

// The Posts tab's address: every filter, the sort, the view and the page size. A bad value is
// dropped rather than failing the page, so an old or edited link still opens.

/** Posts read at a time unless the address asks for another size. */
export const POSTS_PAGE_SIZE_DEFAULT: PageSize = 25;

export const POSTS_VIEWS = ["table", "grid"] as const;
export type PostsView = (typeof POSTS_VIEWS)[number];

export type PostsSort = (typeof RESEARCH_POST_SORTS)[number];
export const DEFAULT_POSTS_SORT: PostsSort = "recent";
export const POSTS_SORT_LABELS: Record<PostsSort, string> = {
  recent: "Newest",
  outlier: "Outlier",
  views: "Views",
};

/** Minimum outliers offered; 3 is a breakout. */
export const OUTLIER_FILTERS = [2, RESEARCH_BREAKOUT_OUTLIER, 5, 10] as const;
export type OutlierFilter = (typeof OUTLIER_FILTERS)[number];
export function outlierFilterLabel(value: OutlierFilter): string {
  return value === RESEARCH_BREAKOUT_OUTLIER
    ? `Breakouts (${value}× or more)`
    : `${value}× or more`;
}

export const SINCE_FILTERS = ["7d", "30d", "90d", "365d"] as const;
export type SinceFilter = (typeof SINCE_FILTERS)[number];
export const SINCE_LABELS: Record<SinceFilter, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  "365d": "Last year",
};
const SINCE_DAYS: Record<SinceFilter, number> = { "7d": 7, "30d": 30, "90d": 90, "365d": 365 };

export const EXTRACTED_FILTERS = ["yes", "no"] as const;
export type ExtractedFilter = (typeof EXTRACTED_FILTERS)[number];
export const EXTRACTED_LABELS: Record<ExtractedFilter, string> = {
  yes: "With a breakdown",
  no: "Listed only",
};

// The router parses search values as JSON first, so `q=2026` arrives as a number.
const textParam = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim().slice(0, 200))
  .pipe(z.string().min(1));

const outlierParam = z
  .union([z.number(), z.string()])
  .transform(Number)
  .pipe(z.union(OUTLIER_FILTERS.map((value) => z.literal(value)) as [z.ZodLiteral<OutlierFilter>]));

export const PostsSearchSchema = z.object({
  q: textParam.optional().catch(undefined),
  platform: z.enum(RESEARCH_PLATFORMS).optional().catch(undefined),
  pageId: IdSchema.optional().catch(undefined),
  kind: z.enum(RESEARCH_POST_KINDS).optional().catch(undefined),
  length: z.enum(RESEARCH_LENGTH_BUCKETS).optional().catch(undefined),
  outlier: outlierParam.optional().catch(undefined),
  since: z.enum(SINCE_FILTERS).optional().catch(undefined),
  extracted: z.enum(EXTRACTED_FILTERS).optional().catch(undefined),
  sort: z.enum(RESEARCH_POST_SORTS).optional().catch(undefined),
  view: z.enum(POSTS_VIEWS).optional().catch(undefined),
  page: pageParam,
  size: sizeParam,
  /** The post open in the detail dialog. */
  post: IdSchema.optional().catch(undefined),
});
export type PostsSearch = z.infer<typeof PostsSearchSchema>;

/** What the list shows, with the defaults filled in. */
export interface PostsFilter {
  q: string;
  platform: ResearchPlatform | null;
  pageId: string | null;
  kind: ResearchPostKind | null;
  /** One length bucket of "Formats and length"; posts without a known length never match. */
  length: ResearchLengthBucket | null;
  outlier: OutlierFilter | null;
  since: SinceFilter | null;
  extracted: ExtractedFilter | null;
  sort: PostsSort;
}

export const EMPTY_POSTS_FILTER: PostsFilter = {
  q: "",
  platform: null,
  pageId: null,
  kind: null,
  length: null,
  outlier: null,
  since: null,
  extracted: null,
  sort: DEFAULT_POSTS_SORT,
};

export function filterFromSearch(search: PostsSearch): PostsFilter {
  return {
    q: search.q ?? "",
    platform: search.platform ?? null,
    pageId: search.pageId ?? null,
    kind: search.kind ?? null,
    length: search.length ?? null,
    outlier: search.outlier ?? null,
    since: search.since ?? null,
    extracted: search.extracted ?? null,
    sort: search.sort ?? DEFAULT_POSTS_SORT,
  };
}

/** The address for a filter; defaults are left out so plain links stay plain. */
export function searchFromFilter(
  filter: PostsFilter,
  keep: Pick<PostsSearch, "view" | "size"> = {},
): PostsSearch {
  return {
    ...(keep.view ? { view: keep.view } : {}),
    ...(keep.size ? { size: keep.size } : {}),
    ...(filter.q ? { q: filter.q } : {}),
    ...(filter.platform ? { platform: filter.platform } : {}),
    ...(filter.pageId ? { pageId: filter.pageId } : {}),
    ...(filter.kind ? { kind: filter.kind } : {}),
    ...(filter.length ? { length: filter.length } : {}),
    ...(filter.outlier !== null ? { outlier: filter.outlier } : {}),
    ...(filter.since ? { since: filter.since } : {}),
    ...(filter.extracted ? { extracted: filter.extracted } : {}),
    ...(filter.sort !== DEFAULT_POSTS_SORT ? { sort: filter.sort } : {}),
  };
}

/** Whether the list is narrowed beyond every post, newest first. */
export function hasFilters(filter: PostsFilter): boolean {
  return (
    filter.q !== "" ||
    filter.platform !== null ||
    filter.pageId !== null ||
    filter.kind !== null ||
    filter.length !== null ||
    filter.outlier !== null ||
    filter.since !== null ||
    filter.extracted !== null
  );
}

/** The `research.posts.page` query for a filter, one numbered page of `size`. */
export function postsPageQuery(
  filter: PostsFilter,
  size: number,
  page: number,
  now: number = Date.now(),
): ResearchPostsPageQueryInput {
  const { limit: _limit, ...rest } = postsQuery(filter, size, now);
  return { ...rest, pageSize: size, ...(page > 1 ? { page } : {}) };
}

/**
 * The `research.posts.list` query for a filter. `since` counts back from the start of today
 * (UTC), so the query, and with it the cache key, holds still through the day.
 */
export function postsQuery(
  filter: PostsFilter,
  limit: number,
  now: number = Date.now(),
): ResearchPostsQueryInput {
  const day = Math.floor(now / 86_400_000) * 86_400_000;
  return {
    limit,
    sort: filter.sort,
    ...(filter.q ? { q: filter.q } : {}),
    ...(filter.platform ? { platform: filter.platform } : {}),
    ...(filter.pageId ? { pageId: filter.pageId } : {}),
    ...(filter.kind ? { kind: filter.kind } : {}),
    ...(filter.length ? { length: filter.length } : {}),
    ...(filter.outlier !== null ? { minOutlier: filter.outlier } : {}),
    ...(filter.since
      ? { since: new Date(day - SINCE_DAYS[filter.since] * 86_400_000).toISOString() }
      : {}),
    ...(filter.extracted ? { extracted: filter.extracted === "yes" ? "true" : "false" } : {}),
  };
}
