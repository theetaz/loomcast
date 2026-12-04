import {
  CONTENT_SEARCH_MAX_LENGTH,
  CONTENT_SORT_KEYS,
  CONTENT_SORTS,
  type ContentSort,
  type ContentSortKey,
  DEFAULT_CONTENT_SORT,
  IdSchema,
  PIPELINE_STATES,
  type PipelineState,
  POST_FORMATS,
  type PostFormat,
} from "@loomcast/contracts";
import { z } from "zod";
import { pageParam, sizeParam } from "@/lib/page-search";
import { focusParam } from "@/lib/use-focus-item";

/** Columns the table sorts by; the server sorts by the same ones. */
export const LIBRARY_SORT_KEYS = CONTENT_SORT_KEYS;
export type LibrarySortKey = ContentSortKey;

/** `title` sorts ascending, `-title` descending. */
const LIBRARY_SORTS = CONTENT_SORTS;
export type LibrarySort = ContentSort;

/** Newest change first, like the API returns them. */
export const DEFAULT_LIBRARY_SORT: LibrarySort = DEFAULT_CONTENT_SORT;

/** What each sort key is called: the table's column labels. */
export const SORT_LABELS: Record<LibrarySortKey, string> = {
  title: "Title",
  series: "Series",
  state: "State",
  version: "Version",
  target: "Target",
  duration: "Length",
  updated: "Updated",
};

/** Rows per page of the library unless the address asks for another size. */
export const LIBRARY_PAGE_SIZE_DEFAULT = 15;

/**
 * Pipeline states from a comma-separated value (`states=script,voice`), in pipeline order without
 * repeats. Unknown states are dropped.
 */
export function parseStates(value: string | null | undefined): PipelineState[] {
  if (!value) return [];
  const wanted = new Set(value.split(",").map((part) => part.trim()));
  return PIPELINE_STATES.filter((state) => wanted.has(state));
}

/**
 * Post formats from a comma-separated value (`types=reel,carousel`), in `POST_FORMATS` order
 * without repeats. Unknown formats are dropped.
 */
export function parseFormats(value: string | null | undefined): PostFormat[] {
  if (!value) return [];
  const wanted = new Set(value.split(",").map((part) => part.trim()));
  return POST_FORMATS.filter((format) => wanted.has(format));
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A calendar day as `YYYY-MM-DD`, as a date input gives it. */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

// The router parses search values as JSON first, so `q=2026` arrives as a number.
const textParam = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim().slice(0, CONTENT_SEARCH_MAX_LENGTH))
  .pipe(z.string().min(1));

const statesParam = z
  .string()
  .transform((value) => parseStates(value).join(","))
  .pipe(z.string().min(1));

const typesParam = z
  .string()
  .transform((value) => parseFormats(value).join(","))
  .pipe(z.string().min(1));

const dayParam = z.string().refine(isDay);

/**
 * The library's filters and sort, as they appear in the address. Every value is optional and an
 * invalid one is dropped rather than failing the page, so an old or edited link still opens.
 */
export const LibrarySearchSchema = z
  .object({
    /** Comma-separated pipeline states; none means every state but archived. */
    states: statesParam.optional().catch(undefined),
    /** Comma-separated post formats (the type chips); none means every type. */
    types: typesParam.optional().catch(undefined),
    series: IdSchema.optional().catch(undefined),
    /** First and last target day, inclusive, in the browser's time zone. */
    from: dayParam.optional().catch(undefined),
    to: dayParam.optional().catch(undefined),
    q: textParam.optional().catch(undefined),
    sort: z.enum(LIBRARY_SORTS).optional().catch(undefined),
    /** The table's page and rows per page; the board ignores them. */
    page: pageParam,
    size: sizeParam,
    /** A video to point out when the list opens; taken out of the address once shown. */
    focus: focusParam,
  })
  // A range that ends before it starts keeps only its start.
  .transform((search) =>
    search.from && search.to && search.to < search.from ? { ...search, to: undefined } : search,
  );
export type LibrarySearch = z.infer<typeof LibrarySearchSchema>;

/** What the library shows, with the address's defaults filled in. */
export interface LibraryFilter {
  /** The workspace whose library this is; null for a search across every workspace. */
  workspaceId: string | null;
  states: PipelineState[];
  /** Post formats to keep; empty or left out means every format. */
  formats?: PostFormat[];
  seriesId: string | null;
  from: string | null;
  to: string | null;
  q: string;
}

export function filterFromSearch(search: LibrarySearch, workspaceId: string | null): LibraryFilter {
  return {
    workspaceId,
    states: parseStates(search.states),
    formats: parseFormats(search.types),
    seriesId: search.series ?? null,
    from: search.from ?? null,
    to: search.to ?? null,
    q: search.q ?? "",
  };
}

/**
 * The address for a filter and sort; defaults are left out so plain links stay plain. A new filter
 * or sort starts again on the first page, so `page` is never carried over; `size` is.
 */
export function searchFromFilter(
  filter: LibraryFilter,
  sort: LibrarySort,
  size?: LibrarySearch["size"],
): LibrarySearch {
  return {
    ...(size ? { size } : {}),
    ...(filter.states.length > 0 ? { states: filter.states.join(",") } : {}),
    ...(filter.formats?.length ? { types: filter.formats.join(",") } : {}),
    ...(filter.seriesId ? { series: filter.seriesId } : {}),
    ...(filter.from ? { from: filter.from } : {}),
    ...(filter.to ? { to: filter.to } : {}),
    ...(filter.q ? { q: filter.q } : {}),
    ...(sort === DEFAULT_LIBRARY_SORT ? {} : { sort }),
  };
}

export function hasFilters(filter: LibraryFilter): boolean {
  return (
    filter.states.length > 0 ||
    (filter.formats?.length ?? 0) > 0 ||
    filter.seriesId !== null ||
    filter.from !== null ||
    filter.to !== null ||
    filter.q !== ""
  );
}

/** The start of a local calendar day, as an ISO timestamp. */
export function startOfDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, date).toISOString();
}

/** The last millisecond of a local calendar day, as an ISO timestamp. */
export function endOfDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, date + 1, 0, 0, 0, -1).toISOString();
}

/**
 * The `content.list` query for a filter. States and formats go comma-separated, as the contracts
 * expect; `formats` is the server's post-type filter.
 */
export function contentListQuery(filter: LibraryFilter) {
  return {
    ...(filter.workspaceId ? { workspaceId: filter.workspaceId } : {}),
    ...(filter.states.length > 0 ? { states: filter.states.join(",") } : {}),
    ...(filter.formats?.length ? { formats: filter.formats.join(",") } : {}),
    ...(filter.seriesId ? { seriesId: filter.seriesId } : {}),
    ...(filter.q ? { q: filter.q } : {}),
    ...(filter.from ? { targetFrom: startOfDay(filter.from) } : {}),
    ...(filter.to ? { targetTo: endOfDay(filter.to) } : {}),
  };
}

export function parseSort(sort: LibrarySort): { key: LibrarySortKey; descending: boolean } {
  return sort.startsWith("-")
    ? { key: sort.slice(1) as LibrarySortKey, descending: true }
    : { key: sort as LibrarySortKey, descending: false };
}
