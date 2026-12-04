import type {
  CursorPage,
  ExtractResearchPostsRequest,
  ResearchPost,
  ResearchPostDetail,
  ResearchPostsQueryInput,
} from "@loomcast/contracts";
import {
  type InfiniteData,
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * Research post query keys. Live events and mutations patch the same caches: every loaded page
 * of every filtered list, and a post's detail.
 */
export const researchPostKeys = {
  all: ["research", "posts"] as const,
  lists: (workspaceId: string) => ["research", "posts", "list", workspaceId] as const,
  list: (workspaceId: string, query: ResearchPostsQueryInput) =>
    ["research", "posts", "list", workspaceId, query] as const,
  detail: (videoId: string) => ["research", "posts", "detail", videoId] as const,
  /** The pages the Page filter offers. */
  filterPages: (workspaceId: string) => ["research", "posts", "filter-pages", workspaceId] as const,
};

export type PostPages = InfiniteData<CursorPage<ResearchPost>, string | undefined>;

/** A filtered list of posts, read a page at a time with the server's cursor. */
export function postsListQueryOptions(workspaceId: string, query: ResearchPostsQueryInput) {
  return infiniteQueryOptions({
    queryKey: researchPostKeys.list(workspaceId, query),
    queryFn: ({ pageParam, signal }) =>
      api.request("research.posts.list", {
        params: { workspaceId },
        query: { ...query, ...(pageParam ? { cursor: pageParam } : {}) },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

/** The workspace's tracked and paused pages, for the Page filter. */
export function filterPagesQueryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: researchPostKeys.filterPages(workspaceId),
    queryFn: ({ signal }) =>
      api.request("research.pages.list", { params: { workspaceId }, signal }),
    select: (data) =>
      data.items
        .filter((page) => page.status === "active" || page.status === "paused")
        .sort((a, b) => a.handle.localeCompare(b.handle)),
    staleTime: 60_000,
  });
}

/** Everything on a post's page. A 404 is an error the page shows as "not found". */
export function postDetailQueryOptions(videoId: string) {
  return queryOptions({
    queryKey: researchPostKeys.detail(videoId),
    queryFn: ({ signal }) => api.request("research.posts.get", { params: { id: videoId }, signal }),
  });
}

/** Replaces a post wherever a loaded list or detail shows it. Lists never gain or lose rows. */
export function storePost(queryClient: QueryClient, post: ResearchPost) {
  queryClient.setQueriesData<PostPages>({ queryKey: researchPostKeys.all }, (data) => {
    if (!data || !Array.isArray((data as Partial<PostPages>).pages)) return data;
    let changed = false;
    const pages = data.pages.map((page) => {
      if (!page.items.some((item) => item.id === post.id)) return page;
      changed = true;
      return { ...page, items: page.items.map((item) => (item.id === post.id ? post : item)) };
    });
    return changed ? { ...data, pages } : data;
  });
  queryClient.setQueryData<ResearchPostDetail>(researchPostKeys.detail(post.id), (detail) =>
    detail ? { ...detail, post } : detail,
  );
}

/**
 * Asks for extractions (at most 20 posts). A post queued here shows as queued at once; the
 * server's `research.post.updated` events follow with the rest.
 */
export function useExtractPosts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ExtractResearchPostsRequest) =>
      api.request("research.posts.extract", { body }),
    onSuccess: ({ results }) => {
      for (const result of results) {
        if (result.outcome !== "queued" && result.outcome !== "reused") continue;
        patchPost(queryClient, result.videoId, (post) =>
          post.extractStatus === "running"
            ? post
            : { ...post, extractStatus: "queued", extractError: null },
        );
        if (result.task) {
          const task = result.task;
          queryClient.setQueryData<ResearchPostDetail>(
            researchPostKeys.detail(result.videoId),
            (detail) => (detail ? { ...detail, task } : detail),
          );
        }
      }
    },
  });
}

/** Changes a post wherever it is loaded. */
export function patchPost(
  queryClient: QueryClient,
  videoId: string,
  change: (post: ResearchPost) => ResearchPost,
) {
  const lists = queryClient.getQueriesData<PostPages>({ queryKey: researchPostKeys.all });
  for (const [, data] of lists) {
    const found = data?.pages?.flatMap((page) => page.items).find((post) => post.id === videoId);
    if (found) {
      storePost(queryClient, change(found));
      return;
    }
  }
  const detail = queryClient.getQueryData<ResearchPostDetail>(researchPostKeys.detail(videoId));
  if (detail) storePost(queryClient, change(detail.post));
}

/** "Save to Knowledge": a reference entry for the post, or the one already made. */
export function useSaveToKnowledge(videoId: string) {
  return useMutation({
    mutationFn: () => api.request("research.posts.toKnowledge", { params: { id: videoId } }),
  });
}
