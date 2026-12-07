import {
  type CursorPage,
  RESEARCH_EVENT_GROUPS,
  type ResearchEvent,
  type ResearchEventGroup,
} from "@loomcast/contracts";
import { type InfiniteData, infiniteQueryOptions, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

// The activity feed's reads: newest first, a page of events at a time, filtered by group, page
// and Mac. A live `research.event.created` is put at the top of every loaded feed it belongs to.

export const EVENTS_PAGE_SIZE = 50;

export interface EventFilters {
  group: ResearchEventGroup | null;
  pageId: string | null;
  deviceId: string | null;
}

export const NO_EVENT_FILTERS: EventFilters = { group: null, pageId: null, deviceId: null };

export const researchEventKeys = {
  feeds: (workspaceId: string) => ["research", "events", workspaceId] as const,
  feed: (workspaceId: string, filters: EventFilters) =>
    ["research", "events", workspaceId, filters] as const,
};

export type EventPages = InfiniteData<CursorPage<ResearchEvent>, string | null>;

export function researchEventsQueryOptions(workspaceId: string, filters: EventFilters) {
  return infiniteQueryOptions({
    queryKey: researchEventKeys.feed(workspaceId, filters),
    queryFn: ({ signal, pageParam }) =>
      api.request("research.events.list", {
        params: { workspaceId },
        query: {
          limit: EVENTS_PAGE_SIZE,
          ...(filters.group ? { groups: filters.group } : {}),
          ...(filters.pageId ? { pageId: filters.pageId } : {}),
          ...(filters.deviceId ? { deviceId: filters.deviceId } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** Whether a feed with `filters` shows `event`. */
export function eventMatches(filters: EventFilters, event: ResearchEvent): boolean {
  if (
    filters.group &&
    !(RESEARCH_EVENT_GROUPS[filters.group] as readonly string[]).includes(event.kind)
  ) {
    return false;
  }
  if (filters.pageId && event.page?.id !== filters.pageId) return false;
  if (filters.deviceId && event.device?.id !== filters.deviceId) return false;
  return true;
}

/** Puts a new event at the top of each loaded feed of its workspace that shows it. */
export function storeEvent(queryClient: QueryClient, event: ResearchEvent) {
  const feeds = queryClient.getQueriesData<EventPages>({
    queryKey: researchEventKeys.feeds(event.workspaceId),
  });
  for (const [key, data] of feeds) {
    const filters = key[3] as EventFilters | undefined;
    if (!data || !filters || !eventMatches(filters, event)) continue;
    const [first, ...rest] = data.pages;
    if (!first || data.pages.some((page) => page.items.some((item) => item.id === event.id))) {
      continue;
    }
    queryClient.setQueryData<EventPages>(key, {
      ...data,
      pages: [{ ...first, items: [event, ...first.items] }, ...rest],
    });
  }
}
