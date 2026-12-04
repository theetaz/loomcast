import type {
  ContentItem,
  ContentItemDetail,
  ContentSort,
  CreateContentItemRequest,
  CursorPage,
  OffsetPage,
  Series,
  Workspace,
} from "@loomcast/contracts";
import {
  type InfiniteData,
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { workspacesQueryOptions } from "@/features/workspaces/queries";
import { api } from "@/lib/api";
import { markListStale } from "@/lib/stale-lists";
import { contentListQuery, endOfDay, type LibraryFilter, startOfDay } from "./search";

/** Items per page of the library. */
export const LIBRARY_PAGE_SIZE = 50;

/** Content and series query keys. Live events and mutations patch the same caches. */
export const contentKeys = {
  all: ["content"] as const,
  lists: ["content", "list"] as const,
  list: (filter: LibraryFilter) => ["content", "list", filter] as const,
  pages: ["content", "page"] as const,
  page: (filter: LibraryFilter, sort: ContentSort, page: number, pageSize: number) =>
    ["content", "page", filter, sort, page, pageSize] as const,
  counts: ["content", "counts"] as const,
  count: (filter: LibraryFilter) => ["content", "counts", filter] as const,
  detail: (id: string) => ["content", "detail", id] as const,
};

/** The key a filter's paged table is marked stale under, whatever its page, sort or size. */
export function libraryListKey(filter: LibraryFilter): string {
  return JSON.stringify(["library", filter]);
}

/** Raw `series.list` pages by workspace (every status), shared by every screen that names series. */
export const seriesKeys = {
  all: ["series"] as const,
  list: (workspaceId: string) => ["series", "list", workspaceId] as const,
};

export type ContentPages = InfiniteData<CursorPage<ContentItem>, string | undefined>;

export function contentListQueryOptions(filter: LibraryFilter) {
  return infiniteQueryOptions({
    queryKey: contentKeys.list(filter),
    queryFn: ({ pageParam, signal }) =>
      api.request("content.list", {
        query: {
          ...contentListQuery(filter),
          limit: LIBRARY_PAGE_SIZE,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

/** One numbered page of the library table, sorted on the server. */
export function contentPageQueryOptions(
  filter: LibraryFilter,
  sort: ContentSort,
  page: number,
  pageSize: number,
) {
  return queryOptions({
    queryKey: contentKeys.page(filter, sort, page, pageSize),
    queryFn: ({ signal }) =>
      api.request("content.page", {
        query: { ...contentListQuery(filter), sort, page, pageSize },
        signal,
      }),
    staleTime: 0,
  });
}

/** How many items a filter matches, in all and per state, for the board's columns. */
export function contentCountsQueryOptions(filter: LibraryFilter) {
  return queryOptions({
    queryKey: contentKeys.count(filter),
    queryFn: ({ signal }) =>
      api.request("content.counts", { query: contentListQuery(filter), signal }),
  });
}

/** Reads every library table page and count again: after the reader's own change. */
export function refreshLibraryPages(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: contentKeys.pages });
  void queryClient.invalidateQueries({ queryKey: contentKeys.counts });
}

export function contentItemQueryOptions(id: string) {
  return queryOptions({
    queryKey: contentKeys.detail(id),
    queryFn: ({ signal }) => api.request("content.get", { params: { id }, signal }),
  });
}

export function seriesListQueryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: seriesKeys.list(workspaceId),
    queryFn: ({ signal }) => api.request("series.list", { params: { workspaceId }, signal }),
    staleTime: 60_000,
  });
}

export interface SeriesOption {
  series: Series;
  workspace: Workspace | null;
}

/**
 * The series the library can name and filter by: those of one workspace, or of every workspace when
 * the library spans them. Sorted by workspace, then name.
 */
export function useSeriesOptions(workspaceId: string | null): {
  options: SeriesOption[];
  byId: Map<string, Series>;
} {
  const workspaces = useQuery({ ...workspacesQueryOptions(), enabled: workspaceId === null });
  const workspaceIds = workspaceId
    ? [workspaceId]
    : (workspaces.data ?? []).map((workspace) => workspace.id);
  const lists = useQueries({
    queries: workspaceIds.map((id) => seriesListQueryOptions(id)),
    combine: (results) => results.map((result) => result.data),
  });

  return useMemo(() => {
    const workspaceById = new Map(
      (workspaces.data ?? []).map((workspace) => [workspace.id, workspace]),
    );
    const options: SeriesOption[] = [];
    for (const list of lists) {
      for (const series of list?.items ?? []) {
        options.push({ series, workspace: workspaceById.get(series.workspaceId) ?? null });
      }
    }
    options.sort(
      (a, b) =>
        (a.workspace?.name ?? "").localeCompare(b.workspace?.name ?? "") ||
        a.series.name.localeCompare(b.series.name),
    );
    return { options, byId: new Map(options.map((option) => [option.series.id, option.series])) };
  }, [workspaces.data, lists]);
}

// Live patching -------------------------------------------------------------------

/**
 * Whether `item` belongs in a list with `filter`. Text search is the server's to decide, so a
 * searched list answers `null`: the item may or may not match.
 */
export function matchesFilter(item: ContentItem, filter: LibraryFilter): boolean | null {
  if (filter.workspaceId && item.workspaceId !== filter.workspaceId) return false;
  if (filter.states.length > 0 ? !filter.states.includes(item.state) : item.state === "archived") {
    return false;
  }
  if (filter.formats?.length && !filter.formats.includes(item.format)) return false;
  if (filter.seriesId && item.seriesId !== filter.seriesId) return false;
  if (filter.from || filter.to) {
    if (!item.targetAt) return false;
    const target = Date.parse(item.targetAt);
    if (filter.from && target < Date.parse(startOfDay(filter.from))) return false;
    if (filter.to && target > Date.parse(endOfDay(filter.to))) return false;
  }
  if (filter.q) return null;
  return true;
}

type ContentPage = OffsetPage<ContentItem>;

/**
 * Applies a live change to the paged tables without moving their rows: a row on a loaded page is
 * replaced where it is, even when it no longer matches; anything else that may belong to a list
 * marks that list stale, so the reader can refresh when they choose. Counts are read again.
 */
function applyToPages(queryClient: QueryClient, item: ContentItem, change: "created" | "changed") {
  for (const [queryKey, data] of queryClient.getQueriesData<ContentPage>({
    queryKey: contentKeys.pages,
  })) {
    const filter = filterOfKey(queryKey);
    if (!data || !filter) continue;
    const cached = data.items.find((entry) => entry.id === item.id);
    if (cached) {
      if (cached.updatedAt > item.updatedAt) continue;
      // Patched, not read: the page keeps the time it was read, so it does not count as current.
      queryClient.setQueryData<ContentPage>(
        queryKey,
        { ...data, items: data.items.map((entry) => (entry.id === item.id ? item : entry)) },
        { updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0 },
      );
      // A row that left the list, or whose sort value moved, belongs elsewhere after a refresh.
      const sort = queryKey[3] as ContentSort | undefined;
      if (matchesFilter(item, filter) === false || (sort && sortValueChanged(cached, item, sort))) {
        markListStale(libraryListKey(filter), "changed");
      }
    } else if (matchesFilter(item, filter) !== false) {
      markListStale(libraryListKey(filter), change);
    }
  }
  void queryClient.invalidateQueries({ queryKey: contentKeys.counts });
}

/** Whether the column `sort` orders by differs between two copies of an item. */
function sortValueChanged(before: ContentItem, after: ContentItem, sort: ContentSort): boolean {
  const key = sort.replace(/^-/, "");
  const fields: Record<string, (item: ContentItem) => unknown> = {
    title: (item) => item.title,
    series: (item) => item.seriesId,
    state: (item) => item.state,
    version: (item) => item.versionNo,
    target: (item) => item.targetAt,
    duration: (item) => item.durationMs,
    updated: (item) => item.updatedAt,
  };
  const read = fields[key];
  return read !== undefined && read(before) !== read(after);
}

function filterOfKey(queryKey: readonly unknown[]): LibraryFilter | null {
  const filter = queryKey[2] as LibraryFilter | undefined;
  return filter && Array.isArray(filter.states) ? filter : null;
}

function mapPages(
  data: ContentPages,
  map: (items: ContentItem[], index: number) => ContentItem[],
): ContentPages {
  return {
    ...data,
    pages: data.pages.map((page, index) => ({ ...page, items: map(page.items, index) })),
  };
}

/**
 * Applies a created or changed item to every loaded library list: replaced where it is, dropped
 * where it no longer matches, and added at the top of lists it newly belongs to (lists are newest
 * change first). An older copy than the cached one is ignored. Searched lists that may now match
 * are refetched, since only the server knows what a search finds.
 */
export function upsertContentItem(
  queryClient: QueryClient,
  item: ContentItem,
  change: "created" | "changed" = "changed",
) {
  applyToPages(queryClient, item, change);
  for (const [queryKey, data] of queryClient.getQueriesData<ContentPages>({
    queryKey: contentKeys.lists,
  })) {
    const filter = filterOfKey(queryKey);
    if (!data || !filter) continue;
    const cached = data.pages.flatMap((page) => page.items).find((entry) => entry.id === item.id);
    if (cached && cached.updatedAt > item.updatedAt) continue;
    const belongs = matchesFilter(item, filter);
    let next: ContentPages;
    if (cached) {
      next =
        belongs === false
          ? mapPages(data, (items) => items.filter((entry) => entry.id !== item.id))
          : mapPages(data, (items) => items.map((entry) => (entry.id === item.id ? item : entry)));
    } else if (belongs === true) {
      next = mapPages(data, (items, index) => (index === 0 ? [item, ...items] : items));
    } else {
      if (belongs === null) void queryClient.invalidateQueries({ queryKey, exact: true });
      continue;
    }
    queryClient.setQueryData(queryKey, next);
  }

  const detail = queryClient.getQueryData<ContentItemDetail>(contentKeys.detail(item.id));
  if (detail && detail.item.updatedAt <= item.updatedAt) {
    queryClient.setQueryData<ContentItemDetail>(contentKeys.detail(item.id), {
      ...detail,
      item,
    });
    // The event carries the item only; the current version and the job come with a refetch.
    // Compared with the loaded version, not the cached item: a later event on the same version
    // must not mark a detail fresh that still holds an older version.
    if (detail.currentVersion.id !== item.currentVersionId) {
      void queryClient.invalidateQueries({ queryKey: contentKeys.detail(item.id) });
    }
  }
}

/** Every loaded library item, for lookups across lists. */
export function cachedContentItems(queryClient: QueryClient): ContentItem[] {
  return queryClient
    .getQueriesData<ContentPages>({ queryKey: contentKeys.lists })
    .flatMap(([, data]) => data?.pages.flatMap((page) => page.items) ?? []);
}

// Mutations -----------------------------------------------------------------------

export function useCreateIdea() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ workspaceId, body }: { workspaceId: string; body: CreateContentItemRequest }) =>
      api.request("content.create", { params: { workspaceId }, body }),
    onSuccess: (detail) => {
      queryClient.setQueryData(contentKeys.detail(detail.item.id), detail);
      upsertContentItem(queryClient, detail.item, "created");
      // The reader's own new idea shows at once.
      refreshLibraryPages(queryClient);
    },
  });
}

/** Starts production up to review; the item's state follows through live events. */
export function useProduceThroughReview() {
  return useMutation({
    mutationFn: (item: ContentItem) =>
      api.request("content.actions", {
        params: { id: item.id },
        body: { action: "produce", through: "review" },
      }),
  });
}

export function useArchiveItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (item: ContentItem) => api.request("content.archive", { params: { id: item.id } }),
    onSuccess: (item) => {
      upsertContentItem(queryClient, item);
      refreshLibraryPages(queryClient);
    },
  });
}
