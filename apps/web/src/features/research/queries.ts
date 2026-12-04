import {
  type CreateResearchPagesRequest,
  type CreateResearchScanRequest,
  type ExtractResearchPostsRequest,
  isActiveResearchScanStatus,
  isActiveStudioRunStatus,
  type List,
  type PutWorkspaceNicheRequest,
  RESEARCH_BREAKOUT_OUTLIER,
  type ResearchPage,
  type ResearchPageDetail,
  type ResearchScan,
  type ResearchTask,
  type ResearchTasksQuery,
  type UpdateResearchPageRequest,
  type UpdateResearchSettingsRequest,
} from "@loomcast/contracts";
import {
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api";
import { SCAN_POLL_MS } from "./page/polling";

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
  queryClient.setQueryData<ResearchPageDetail>(researchKeys.page(page.id), (detail) =>
    detail ? { ...detail, page } : detail,
  );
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

/** After pages change: the map, the counts and the tasks a new listing queued. */
function invalidateWorkspace(queryClient: QueryClient, workspaceId: string) {
  void queryClient.invalidateQueries({ queryKey: researchKeys.landscape(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: researchKeys.tasks(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: researchKeys.usage(workspaceId) });
}

/** Adds up to 20 pages at once; each one's first listing is queued. */
export function useAddPages(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateResearchPagesRequest) =>
      api.request("research.pages.create", { params: { workspaceId }, body }),
    onSuccess: ({ pages }) => {
      for (const page of pages) cachePage(queryClient, page);
      invalidateWorkspace(queryClient, workspaceId);
    },
  });
}

/** Pauses, resumes or archives a page, changes its cadence or pins its judged relevance. */
export function useUpdatePage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ page, body }: { page: ResearchPage; body: UpdateResearchPageRequest }) =>
      api.request("research.pages.update", { params: { id: page.id }, body }),
    onSuccess: (page) => {
      cachePage(queryClient, page);
      void queryClient.invalidateQueries({ queryKey: researchKeys.page(page.id), exact: true });
      void queryClient.invalidateQueries({ queryKey: researchKeys.landscape(page.workspaceId) });
    },
  });
}

/** Removes a page with its posts; its tasks are cancelled. */
export function useDeletePage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (page: ResearchPage) =>
      api.request("research.pages.delete", { params: { id: page.id } }),
    onSuccess: (_data, page) => {
      queryClient.setQueryData<List<ResearchPage>>(researchKeys.pages(page.workspaceId), (list) =>
        list ? { items: list.items.filter((item) => item.id !== page.id) } : list,
      );
      queryClient.removeQueries({ queryKey: researchKeys.page(page.id) });
      invalidateWorkspace(queryClient, page.workspaceId);
    },
  });
}

/** Stores the summary of a scan the API started on its page. */
export function cacheScanOnPage(queryClient: QueryClient, page: ResearchPage, scan: ResearchScan) {
  const activeScan = {
    id: scan.id,
    kind: scan.kind,
    status: scan.status,
    counts: scan.counts,
    createdAt: scan.createdAt,
  };
  cachePage(queryClient, { ...page, activeScan });
  void queryClient.invalidateQueries({ queryKey: researchKeys.page(page.id), exact: true });
  void queryClient.invalidateQueries({ queryKey: researchKeys.tasks(page.workspaceId) });
}

/** "Refresh now": a listing of kind `refresh`, refused while a scan runs. */
export function useRefreshPage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (page: ResearchPage) =>
      api.request("research.pages.refresh", { params: { id: page.id } }),
    onSuccess: (scan, page) => cacheScanOnPage(queryClient, page, scan),
  });
}

/** A page with what its profile shows beside the tables. */
export function researchPageQueryOptions(id: string) {
  return queryOptions({
    queryKey: researchKeys.page(id),
    queryFn: ({ signal }) => api.request("research.pages.get", { params: { id }, signal }),
  });
}

/** The page's account snapshots and posts per week. */
export function researchHistoryQueryOptions(id: string) {
  return queryOptions({
    queryKey: researchKeys.history(id),
    queryFn: ({ signal }) => api.request("research.pages.history", { params: { id }, signal }),
  });
}

/** When the page posts: weekday by hour in the workspace's time zone. */
export function researchScheduleQueryOptions(id: string) {
  return queryOptions({
    queryKey: researchKeys.schedule(id),
    queryFn: ({ signal }) => api.request("research.pages.schedule", { params: { id }, signal }),
  });
}

/** The page's breakouts we hold, best first: the profile's cover grid. */
export const BREAKOUTS_SHOWN = 12;

export function researchBreakoutsQueryOptions(workspaceId: string, pageId: string) {
  return queryOptions({
    queryKey: [...researchKeys.posts(workspaceId), { pageId, breakouts: true }] as const,
    queryFn: ({ signal }) =>
      api.request("research.posts.list", {
        params: { workspaceId },
        query: {
          pageId,
          minOutlier: RESEARCH_BREAKOUT_OUTLIER,
          sort: "outlier",
          limit: BREAKOUTS_SHOWN,
        },
        signal,
      }),
  });
}

/** Rows of a page's posts table per load. */
export const PAGE_POSTS_SIZE = 20;

/** A page's posts, newest first, a page of rows at a time. */
export function researchPagePostsQueryOptions(workspaceId: string, pageId: string) {
  return infiniteQueryOptions({
    queryKey: [...researchKeys.posts(workspaceId), { pageId }] as const,
    queryFn: ({ signal, pageParam }) =>
      api.request("research.posts.list", {
        params: { workspaceId },
        query: {
          pageId,
          sort: "recent",
          limit: PAGE_POSTS_SIZE,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

/**
 * Extracts up to 20 posts. A post already on its way answers its task (`reused`), a post with a
 * breakdown is left alone (`already_done`), images and text posts are `skipped`.
 */
export function useExtractPosts(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ExtractResearchPostsRequest) =>
      api.request("research.posts.extract", { body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: researchKeys.posts(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: researchKeys.tasks(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: researchKeys.usage(workspaceId) });
    },
  });
}

/**
 * A scan with its tasks, oldest first. Read again every few seconds while it is active, besides
 * the live events.
 */
export function researchScanQueryOptions(id: string) {
  return queryOptions({
    queryKey: researchKeys.scan(id),
    queryFn: ({ signal }) => api.request("research.scans.get", { params: { id }, signal }),
    refetchInterval: (query) =>
      query.state.data && isActiveResearchScanStatus(query.state.data.scan.status)
        ? SCAN_POLL_MS
        : false,
  });
}

/** "Scan now": list the page, extract the top N at a depth (or the pasted links), then report. */
export function useScanPage(page: ResearchPage) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateResearchScanRequest) =>
      api.request("research.pages.scan", { params: { id: page.id }, body }),
    onSuccess: (scan) => cacheScanOnPage(queryClient, page, scan),
  });
}

/** Cancels a scan's queued and running tasks. */
export function useCancelScan(page: ResearchPage) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (scanId: string) =>
      api.request("research.scans.cancel", { params: { id: scanId } }),
    onSuccess: (scan) => {
      cachePage(queryClient, { ...page, activeScan: null });
      void queryClient.invalidateQueries({ queryKey: researchKeys.page(page.id), exact: true });
      void queryClient.invalidateQueries({ queryKey: researchKeys.scan(scan.id) });
      void queryClient.invalidateQueries({ queryKey: researchKeys.tasks(page.workspaceId) });
    },
  });
}

/** The Activity table: tasks newest first, filtered, a page of rows at a time. */
export function researchTasksTableQueryOptions(
  workspaceId: string,
  filters: Omit<ResearchTasksQuery, "cursor" | "limit">,
) {
  return infiniteQueryOptions({
    queryKey: [...researchKeys.tasks(workspaceId), "table", filters] as const,
    queryFn: ({ signal, pageParam }) =>
      api.request("research.tasks.list", {
        params: { workspaceId },
        query: { ...filters, limit: TASKS_PAGE_SIZE, ...(pageParam ? { cursor: pageParam } : {}) },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** Cancels a queued or running task. */
export function useCancelTask(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (task: ResearchTask) =>
      api.request("research.tasks.cancel", { params: { id: task.id } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: researchKeys.tasks(workspaceId) });
    },
  });
}

/** Runs a task waiting for its automatic retry now. */
export function useRetryTaskNow(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (task: ResearchTask) =>
      api.request("research.tasks.retryNow", { params: { id: task.id } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: researchKeys.tasks(workspaceId) });
    },
  });
}

/** What the workspace used today and in total, against its limits. */
export function researchUsageQueryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: researchKeys.usage(workspaceId),
    queryFn: ({ signal }) => api.request("research.usage", { params: { workspaceId }, signal }),
  });
}

/** The two daily caps. */
export function useUpdateResearchSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateResearchSettingsRequest) =>
      api.request("research.settings", { params: { workspaceId }, body }),
    onSuccess: (usage) => queryClient.setQueryData(researchKeys.usage(workspaceId), usage),
  });
}

/** Drops the oldest sprites of posts that are not breakouts, back under 90% of the budget. */
export function useDropFrames(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.request("research.frames.drop", { params: { workspaceId }, body: {} }),
    onSuccess: ({ usage }) => queryClient.setQueryData(researchKeys.usage(workspaceId), usage),
  });
}

/** An old competitor, read once to find the research page it became. */
export function legacyCompetitorQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["research", "legacy-competitor", id] as const,
    queryFn: ({ signal }) => api.request("competitors.get", { params: { id }, signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** An old competitor scan, shown read-only beside the page it became. */
export function legacyScanQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["research", "legacy-scan", id] as const,
    queryFn: ({ signal }) => api.request("competitorScans.get", { params: { id }, signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}
