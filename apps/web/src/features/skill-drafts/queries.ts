import type {
  CreateSkillDraftInput,
  List,
  SkillDraft,
  SkillDraftStatus,
  SkillDraftSummary,
  UpdateSkillDraftRequest,
} from "@loomcast/contracts";
import { type QueryClient, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { skillKeys } from "@/features/skills/queries";
import { api } from "@/lib/api";
import { useLiveEvent, useLiveReconnect } from "@/lib/live";

/**
 * Skill draft query keys. A draft's detail and its checks are read apart: the checks change on
 * every save, the detail only when someone saves or an author run writes.
 */
export const skillDraftKeys = {
  all: ["skill-drafts"] as const,
  lists: (workspaceId: string) => ["skill-drafts", "list", workspaceId] as const,
  list: (workspaceId: string, status: SkillDraftStatus | null) =>
    ["skill-drafts", "list", workspaceId, status ?? "live"] as const,
  detail: (id: string) => ["skill-drafts", "detail", id] as const,
  checks: (id: string) => ["skill-drafts", "checks", id] as const,
};

/** A workspace's drafts, newest change first. Without a status, every draft but discarded ones. */
export function skillDraftsQueryOptions(workspaceId: string, status: SkillDraftStatus | null) {
  return queryOptions({
    queryKey: skillDraftKeys.list(workspaceId, status),
    queryFn: ({ signal }) =>
      api.request("skillDrafts.list", {
        params: { workspaceId },
        query: status === null ? {} : { status },
        signal,
      }),
    select: (list: List<SkillDraftSummary>) => list.items,
  });
}

/** One draft with its files. A 404 is an error the page shows as "not found". */
export function skillDraftQueryOptions(id: string) {
  return queryOptions({
    queryKey: skillDraftKeys.detail(id),
    queryFn: ({ signal }) => api.request("skillDrafts.get", { params: { id }, signal }),
  });
}

/** What the server checks on every save; `canPublish` is false while any check is an error. */
export function skillDraftChecksQueryOptions(id: string) {
  return queryOptions({
    queryKey: skillDraftKeys.checks(id),
    queryFn: ({ signal }) => api.request("skillDrafts.checks", { params: { id }, signal }),
  });
}

/** A draft as the server answered it: its detail, fresh checks and the lists it appears in. */
export function storeSkillDraft(queryClient: QueryClient, draft: SkillDraft) {
  queryClient.setQueryData(skillDraftKeys.detail(draft.id), draft);
  void queryClient.invalidateQueries({ queryKey: skillDraftKeys.checks(draft.id) });
  void queryClient.invalidateQueries({ queryKey: skillDraftKeys.lists(draft.workspaceId) });
}

/** Starts a draft from a project's artifacts (an author run is queued) or forks a skill. */
export function useCreateSkillDraft(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateSkillDraftInput) =>
      api.request("skillDrafts.create", { params: { workspaceId }, body }),
    onSuccess: (draft) => storeSkillDraft(queryClient, draft),
  });
}

/** Saves a draft's files (and name) against the version it was read at; a stale one answers 409. */
export function useUpdateSkillDraft(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateSkillDraftRequest) =>
      api.request("skillDrafts.update", { params: { id }, body }),
    onSuccess: (draft) => storeSkillDraft(queryClient, draft),
  });
}

/** Queues an author run that edits the draft as asked; the draft reads as drafting meanwhile. */
export function useReviseSkillDraft(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (instruction: string) =>
      api.request("skillDrafts.revise", { params: { id }, body: { instruction } }),
    onSuccess: (draft) => storeSkillDraft(queryClient, draft),
  });
}

/**
 * Publishes a draft as the signed-in person: a new skill, or the next version of this
 * workspace's skill of that name. The catalogue and the skill's pages read again.
 */
export function usePublishSkillDraft(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changelog: string) =>
      api.request("skillDrafts.publish", {
        params: { id },
        body: changelog.trim() ? { changelog: changelog.trim() } : {},
      }),
    onSuccess: ({ draft }) => {
      storeSkillDraft(queryClient, draft);
      void queryClient.invalidateQueries({ queryKey: skillKeys.all });
    },
  });
}

/** Discards a draft (it stays, as discarded) and cancels its active author run. */
export function useDiscardSkillDraft(draft: Pick<SkillDraft, "id" | "workspaceId">) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.request("skillDrafts.delete", { params: { id: draft.id } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: skillDraftKeys.detail(draft.id) });
      void queryClient.invalidateQueries({ queryKey: skillDraftKeys.lists(draft.workspaceId) });
    },
  });
}

/** The draft as the server has it now, bypassing the cache (to reload or overwrite). */
export function useFetchLatestDraft() {
  const queryClient = useQueryClient();
  return (id: string): Promise<SkillDraft> =>
    queryClient.fetchQuery({ ...skillDraftQueryOptions(id), staleTime: 0 });
}

/**
 * Keeps drafts current while a page shows them: an author run, a save in another tab or a
 * publish elsewhere sends `skill_draft.updated`.
 */
export function useSkillDraftsLive() {
  const queryClient = useQueryClient();
  useLiveEvent("skill_draft.updated", ({ payload }) => {
    const { draft } = payload;
    void queryClient.invalidateQueries({ queryKey: skillDraftKeys.lists(draft.workspaceId) });
    const cached = queryClient.getQueryData<SkillDraft>(skillDraftKeys.detail(draft.id));
    if (cached && (cached.updatedAt !== draft.updatedAt || cached.status !== draft.status)) {
      void queryClient.invalidateQueries({ queryKey: skillDraftKeys.detail(draft.id) });
      void queryClient.invalidateQueries({ queryKey: skillDraftKeys.checks(draft.id) });
    }
  });
  // Events may have been missed while the stream was down.
  useLiveReconnect(() => void queryClient.invalidateQueries({ queryKey: skillDraftKeys.all }));
}
