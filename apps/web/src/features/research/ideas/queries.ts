import {
  isActiveIdeaRunStatus,
  type ResearchIdea,
  type ResearchIdeasResponse,
  type UpdateResearchIdeaSettingsRequest,
} from "@loomcast/contracts";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** Ideas cache keys: every day of a workspace under one prefix. */
export const ideasKeys = {
  all: (workspaceId: string) => ["research", "ideas", workspaceId] as const,
  day: (workspaceId: string, day: string | null) =>
    ["research", "ideas", workspaceId, day ?? "today"] as const,
};

/** While a run collects or refines, the page reads it again this often (live events also do). */
export const IDEAS_POLL_MS = 4_000;

/** A day's ideas (today without `day`), read again while its run is on its way. */
export function ideasQueryOptions(workspaceId: string, day: string | null = null) {
  return queryOptions({
    queryKey: ideasKeys.day(workspaceId, day),
    queryFn: ({ signal }) =>
      api.request("research.ideas.list", {
        params: { workspaceId },
        query: day === null ? {} : { day },
        signal,
      }),
    refetchInterval: (query) => {
      const run = query.state.data?.run;
      return run && isActiveIdeaRunStatus(run.status) ? IDEAS_POLL_MS : false;
    },
  });
}

/** Puts an idea the API returned into every cached day that holds it. */
function cacheIdea(queryClient: ReturnType<typeof useQueryClient>, idea: ResearchIdea) {
  queryClient.setQueriesData<ResearchIdeasResponse>(
    { queryKey: ideasKeys.all(idea.workspaceId) },
    (data) =>
      data
        ? {
            ...data,
            ideas: data.ideas.map((entry) =>
              entry.id === idea.id ? { ...idea, evidence: entry.evidence } : entry,
            ),
          }
        : data,
  );
}

/** "Run now": today's run starts again; the page polls until it ranked. */
export function useRunIdeas(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.request("research.ideas.run", { params: { workspaceId } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ideasKeys.all(workspaceId) }),
  });
}

/** Shortlists, dismisses or resets an idea. */
export function useUpdateIdea() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      idea,
      status,
    }: {
      idea: ResearchIdea;
      status: "new" | "shortlisted" | "dismissed";
    }) => api.request("research.ideas.update", { params: { id: idea.id }, body: { status } }),
    onSuccess: (idea) => cacheIdea(queryClient, idea),
  });
}

/** Saves the ideas settings; the next run uses them. */
export function useSaveIdeaSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateResearchIdeaSettingsRequest) =>
      api.request("research.ideas.settings", { params: { workspaceId }, body }),
    onSuccess: (settings) => {
      queryClient.setQueriesData<ResearchIdeasResponse>(
        { queryKey: ideasKeys.all(workspaceId) },
        (data) => (data ? { ...data, settings } : data),
      );
    },
  });
}

/** "Start a Studio project" from an idea; the idea becomes `made`. */
export function useIdeaToProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idea, title, brief }: { idea: ResearchIdea; title?: string; brief?: string }) =>
      api.request("research.ideas.toProject", {
        params: { id: idea.id },
        body: { ...(title ? { title } : {}), ...(brief ? { brief } : {}) },
      }),
    onSuccess: ({ idea }) => {
      cacheIdea(queryClient, idea);
      void queryClient.invalidateQueries({ queryKey: ideasKeys.all(idea.workspaceId) });
    },
  });
}
