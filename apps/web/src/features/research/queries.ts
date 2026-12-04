import {
  isActiveStudioRunStatus,
  type List,
  type PutWorkspaceNicheRequest,
  type ResearchPage,
  type ResearchTask,
  type ResearchTasksQuery,
} from "@loomcast/contracts";
import { type QueryClient, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** Research query keys. Live events and mutations patch the same caches. */
export const researchKeys = {
  all: ["research"] as const,
  niche: (workspaceId: string) => ["research", "niche", workspaceId] as const,
  landscape: (workspaceId: string) => ["research", "landscape", workspaceId] as const,
  pages: (workspaceId: string) => ["research", "pages", workspaceId] as const,
  page: (id: string) => ["research", "page", id] as const,
  history: (id: string) => ["research", "page", id, "history"] as const,
  schedule: (id: string) => ["research", "page", id, "schedule"] as const,
  posts: (workspaceId: string) => ["research", "posts", workspaceId] as const,
  tasks: (workspaceId: string) => ["research", "tasks", workspaceId] as const,
  scan: (id: string) => ["research", "scan", id] as const,
  usage: (workspaceId: string) => ["research", "usage", workspaceId] as const,
};

/** Every page of the workspace, most relevant first. */
export function researchPagesQueryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: researchKeys.pages(workspaceId),
    queryFn: ({ signal }) =>
      api.request("research.pages.list", { params: { workspaceId }, signal }),
  });
}

/** Rows of the tasks table the Activity tab asks for at once. */
export const TASKS_PAGE_SIZE = 50;

/** The newest research tasks, filtered. Without filters it also counts the Activity tab. */
export function researchTasksQueryOptions(
  workspaceId: string,
  filters: Omit<ResearchTasksQuery, "cursor" | "limit"> = {},
) {
  return queryOptions({
    queryKey: [...researchKeys.tasks(workspaceId), filters] as const,
    queryFn: ({ signal }) =>
      api.request("research.tasks.list", {
        params: { workspaceId },
        query: { ...filters, limit: TASKS_PAGE_SIZE },
        signal,
      }),
  });
}

/** Tasks still on their way: queued or running. */
export function activeTaskCount(tasks: readonly ResearchTask[]): number {
  return tasks.filter((task) => isActiveStudioRunStatus(task.status)).length;
}

/** Pages a person still follows: every page but archived ones and suggestions. */
export function trackedPages(pages: readonly ResearchPage[]): ResearchPage[] {
  return pages.filter((page) => page.status === "active" || page.status === "paused");
}

/** Stores a page the API returned in its workspace's list and its profile. */
export function cachePage(queryClient: QueryClient, page: ResearchPage) {
  queryClient.setQueryData<List<ResearchPage>>(researchKeys.pages(page.workspaceId), (list) => {
    if (!list) return list;
    const present = list.items.some((item) => item.id === page.id);
    return {
      items: present
        ? list.items.map((item) => (item.id === page.id ? page : item))
        : [page, ...list.items],
    };
  });
}

/** The workspace's niche; the empty niche until someone names it. */
export function nicheQueryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: researchKeys.niche(workspaceId),
    queryFn: ({ signal }) => api.request("niche.get", { params: { workspaceId }, signal }),
  });
}

/**
 * Replaces the niche. The server recomputes every page's relevance afterwards, so the map and the
 * pages are read again.
 */
export function useSaveNiche(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PutWorkspaceNicheRequest) =>
      api.request("niche.put", { params: { workspaceId }, body }),
    onSuccess: (niche) => {
      queryClient.setQueryData(researchKeys.niche(workspaceId), niche);
      void queryClient.invalidateQueries({ queryKey: researchKeys.landscape(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: researchKeys.pages(workspaceId) });
    },
  });
}

/** The map, "Study first" and "This week". */
export function researchLandscapeQueryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: researchKeys.landscape(workspaceId),
    queryFn: ({ signal }) =>
      api.request("research.landscape", { params: { workspaceId }, query: {}, signal }),
  });
}
