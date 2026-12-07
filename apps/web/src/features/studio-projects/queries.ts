import {
  CONTENT_PITCH_MAX_LENGTH,
  type CreateStudioCommentRequest,
  type CreateStudioLibraryItemRequest,
  type CreateStudioNoteRequest,
  type CreateStudioProjectInput,
  type CreateStudioRunRequest,
  type CreateStudioSkillRunInput,
  type CreateStudioSourceRequest,
  type CreateStudioTextArtifactRequest,
  isActiveStudioRunStatus,
  type OffsetPage,
  type PageStudioProjectsQuery,
  type RequestStudioReviewInput,
  type SetStudioPipelineRequest,
  type StudioArtifact,
  type StudioArtifactDetail,
  type StudioComment,
  type StudioNote,
  type StudioProject,
  type StudioProjectDetail,
  type StudioRun,
  type StudioRunSummary,
  type StudioStageReview,
  type UpdateStudioArtifactRequest,
  type UpdateStudioNoteRequest,
  type UpdateStudioProjectRequest,
} from "@loomcast/contracts";
import { type QueryClient, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * Studio project query keys. Live events and mutations patch the same caches: a page of the list,
 * a project's detail, a run's detail and an artifact with its text.
 */
export const studioKeys = {
  all: ["studio"] as const,
  pages: (workspaceId: string) => ["studio", "projects", workspaceId] as const,
  page: (workspaceId: string, query: PageStudioProjectsQuery) =>
    ["studio", "projects", workspaceId, query] as const,
  detail: (projectId: string) => ["studio", "project", projectId] as const,
  run: (runId: string) => ["studio", "run", runId] as const,
  artifact: (artifactId: string) => ["studio", "artifact", artifactId] as const,
};

export type StudioProjectPage = OffsetPage<StudioProject>;

export function projectsPageQueryOptions(workspaceId: string, query: PageStudioProjectsQuery) {
  return queryOptions({
    queryKey: studioKeys.page(workspaceId, query),
    queryFn: ({ signal }) =>
      api.request("studio.projects.page", { params: { workspaceId }, query, signal }),
  });
}

/** The fields of a run a project card shows. */
export function runSummary(run: StudioRun): StudioRunSummary {
  return {
    id: run.id,
    studioProjectId: run.studioProjectId,
    sourceId: run.sourceId,
    stage: run.stage,
    tool: run.tool,
    toolLabel: run.toolLabel,
    executor: run.executor,
    status: run.status,
    progress: run.progress,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

/** Replaces a project wherever a loaded list page shows it. Pages never gain or lose rows here. */
export function patchProjectPages(
  queryClient: QueryClient,
  workspaceId: string,
  projectId: string,
  change: (project: StudioProject) => StudioProject,
) {
  queryClient.setQueriesData<StudioProjectPage>(
    { queryKey: studioKeys.pages(workspaceId) },
    (page) => {
      if (!page?.items.some((project) => project.id === projectId)) return page;
      return {
        ...page,
        items: page.items.map((project) => (project.id === projectId ? change(project) : project)),
      };
    },
  );
}

/**
 * A run moved: the card of its project shows it while it is queued or running, and drops it once
 * it ends (the next event or read brings the project's next active run, if any).
 */
export function runOnCards(queryClient: QueryClient, run: StudioRun) {
  patchProjectPages(queryClient, run.workspaceId, run.studioProjectId, (project) => {
    if (isActiveStudioRunStatus(run.status)) {
      const current = project.activeRun;
      // A newer active run keeps the card; an older one only replaces itself.
      if (current && current.id !== run.id && current.createdAt > run.createdAt) return project;
      return { ...project, activeRun: runSummary(run) };
    }
    return project.activeRun?.id === run.id ? { ...project, activeRun: null } : project;
  });
}

/** Everything on a project's page. A 404 is an error the page shows as "not found". */
export function projectQueryOptions(projectId: string) {
  return queryOptions({
    queryKey: studioKeys.detail(projectId),
    queryFn: ({ signal }) =>
      api.request("studio.projects.get", { params: { id: projectId }, signal }),
  });
}

/** Creates a project; the list pages read again so it shows where it belongs. */
export function useCreateProject(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStudioProjectInput) =>
      api.request("studio.projects.create", { params: { workspaceId }, body }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: studioKeys.pages(workspaceId) }),
  });
}

/** Patches a project's detail in place; a detail not loaded stays unloaded. */
export function patchDetail(
  queryClient: QueryClient,
  projectId: string,
  change: (detail: StudioProjectDetail) => StudioProjectDetail,
) {
  queryClient.setQueryData<StudioProjectDetail>(studioKeys.detail(projectId), (detail) =>
    detail ? change(detail) : detail,
  );
}

/** A project as the server answered it, on its page and on every list page that shows it. */
export function storeProject(queryClient: QueryClient, project: StudioProject) {
  patchDetail(queryClient, project.id, (detail) => ({ ...detail, project }));
  patchProjectPages(queryClient, project.workspaceId, project.id, () => project);
}

/** Renames a project, edits its brief or sets it active or done. */
export function useUpdateProject(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateStudioProjectRequest) =>
      api.request("studio.projects.update", { params: { id: projectId }, body }),
    onSuccess: (project) => storeProject(queryClient, project),
  });
}

/** Archives or restores a project. The list pages read again: it moves between statuses. */
export function useArchiveProject(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: "archive" | "restore") =>
      api.request(action === "archive" ? "studio.projects.archive" : "studio.projects.restore", {
        params: { id: projectId },
      }),
    onSuccess: (project) => {
      storeProject(queryClient, project);
      void queryClient.invalidateQueries({ queryKey: studioKeys.pages(project.workspaceId) });
    },
  });
}

/** Changes some stages: status, skill or note. A reported stage's status is refused (409). */
export function useSetPipeline(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SetStudioPipelineRequest) =>
      api.request("studio.projects.setPipeline", { params: { id: projectId }, body }),
    onSuccess: (project) => storeProject(queryClient, project),
  });
}

/** A run as it is now, in its project's run list (newest first) and its own cache. */
export function storeRun(queryClient: QueryClient, run: StudioRun) {
  patchDetail(queryClient, run.studioProjectId, (detail) => {
    const others = detail.runs.filter((entry) => entry.id !== run.id);
    const runs = [run, ...others].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ...detail, runs };
  });
  queryClient.setQueryData<{ run: StudioRun }>(studioKeys.run(run.id), (detail) =>
    detail ? { ...detail, run } : detail,
  );
}

/** Adds a link, an uploaded file, a Library item or a Knowledge reference as a source. */
export function useAddSource(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStudioSourceRequest) =>
      api.request("studio.sources.create", { params: { id: projectId }, body }),
    onSuccess: (source) =>
      patchDetail(queryClient, projectId, (detail) => ({
        ...detail,
        sources: [...detail.sources.filter((entry) => entry.id !== source.id), source],
      })),
  });
}

/** Removes a source; its runs stay, without a source. */
export function useRemoveSource(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sourceId: string) =>
      api.request("studio.sources.delete", { params: { id: sourceId } }),
    onSuccess: (_answer, sourceId) =>
      patchDetail(queryClient, projectId, (detail) => ({
        ...detail,
        sources: detail.sources.filter((source) => source.id !== sourceId),
        runs: detail.runs.map((run) =>
          run.sourceId === sourceId ? { ...run, sourceId: null } : run,
        ),
      })),
  });
}

/** Queues a tool run; it waits for a studio agent. */
export function useStartRun(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStudioRunRequest) =>
      api.request("studio.runs.create", { params: { id: projectId }, body }),
    onSuccess: ({ run }) => storeRun(queryClient, run),
  });
}

/** "Try now": a run that waits to be retried goes back in the queue at once. */
export function useRetryNow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api.request("studio.runs.retryNow", { params: { id: runId } }),
    onSuccess: (run) => storeRun(queryClient, run),
  });
}

/** "Check by eye": queues the eye review of a succeeded analysis on the Mac that holds it. */
export function useReviewRun() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (analysisRunId: string) =>
      api.request("studio.runs.review", { params: { id: analysisRunId } }),
    onSuccess: (run) => storeRun(queryClient, run),
  });
}

/** A run with its artifacts and the last lines of its log. */
export function runDetailQueryOptions(runId: string) {
  return queryOptions({
    queryKey: studioKeys.run(runId),
    queryFn: ({ signal }) => api.request("studio.runs.get", { params: { id: runId }, signal }),
  });
}

/** Cancels a queued or running run. */
export function useCancelRun() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api.request("studio.runs.cancel", { params: { id: runId } }),
    onSuccess: (run) => storeRun(queryClient, run),
  });
}

/** One artifact with its text (third-party data when a run produced it). */
export function artifactQueryOptions(artifactId: string) {
  return queryOptions({
    queryKey: studioKeys.artifact(artifactId),
    queryFn: ({ signal }) =>
      api.request("studio.artifacts.get", { params: { id: artifactId }, signal }),
    staleTime: 5 * 60_000,
  });
}

/** An artifact as the server answered it, in its project's list. */
export function storeArtifact(queryClient: QueryClient, artifact: StudioArtifact) {
  patchDetail(queryClient, artifact.studioProjectId, (detail) => ({
    ...detail,
    artifacts: detail.artifacts.some((entry) => entry.id === artifact.id)
      ? detail.artifacts.map((entry) => (entry.id === artifact.id ? artifact : entry))
      : [...detail.artifacts, artifact],
  }));
}

/** Pins, unpins or renames an artifact. */
export function useUpdateArtifact() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateStudioArtifactRequest }) =>
      api.request("studio.artifacts.update", { params: { id }, body }),
    onSuccess: (artifact) => storeArtifact(queryClient, artifact),
  });
}

/**
 * Saves text written in the app as a new artifact, such as the next script version. Its text goes
 * into the artifact's cache too, so the new version shows without reading it back.
 */
export function useCreateTextArtifact(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStudioTextArtifactRequest) =>
      api.request("studio.artifacts.createText", { params: { id: projectId }, body }),
    onSuccess: (artifact, body) => {
      storeArtifact(queryClient, artifact);
      queryClient.setQueryData<StudioArtifactDetail>(studioKeys.artifact(artifact.id), {
        ...artifact,
        text: body.text,
      });
    },
  });
}

/**
 * Marks a script version final: the answer is its pinned `script.final` copy. The project is read
 * again, since the `script` stage is done now.
 */
export function useMarkFinal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (artifactId: string) =>
      api.request("studio.artifacts.markFinal", { params: { id: artifactId } }),
    onSuccess: (artifact) => {
      storeArtifact(queryClient, artifact);
      void queryClient.invalidateQueries({ queryKey: studioKeys.detail(artifact.studioProjectId) });
    },
  });
}

/** Runs a text stage's skill on the project's artifacts; it waits for a studio Mac. */
export function useStartSkillRun(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStudioSkillRunInput) =>
      api.request("studio.skillRuns.create", { params: { id: projectId }, body }),
    onSuccess: (run) => storeRun(queryClient, run),
  });
}

/** Removes an uploaded file or an output. */
export function useDeleteArtifact(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (artifactId: string) =>
      api.request("studio.artifacts.delete", { params: { id: artifactId } }),
    onSuccess: (_answer, artifactId) =>
      patchDetail(queryClient, projectId, (detail) => ({
        ...detail,
        artifacts: detail.artifacts.filter((artifact) => artifact.id !== artifactId),
      })),
  });
}

function storeNote(queryClient: QueryClient, note: StudioNote) {
  patchDetail(queryClient, note.studioProjectId, (detail) => ({
    ...detail,
    notes: detail.notes.some((entry) => entry.id === note.id)
      ? detail.notes.map((entry) => (entry.id === note.id ? note : entry))
      : [...detail.notes, note],
  }));
}

export function useCreateNote(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStudioNoteRequest) =>
      api.request("studio.notes.create", { params: { id: projectId }, body }),
    onSuccess: (note) => storeNote(queryClient, note),
  });
}

export function useUpdateNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateStudioNoteRequest }) =>
      api.request("studio.notes.update", { params: { id }, body }),
    onSuccess: (note) => storeNote(queryClient, note),
  });
}

export function useDeleteNote(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (noteId: string) => api.request("studio.notes.delete", { params: { id: noteId } }),
    onSuccess: (_answer, noteId) =>
      patchDetail(queryClient, projectId, (detail) => ({
        ...detail,
        notes: detail.notes.filter((note) => note.id !== noteId),
      })),
  });
}

function storeComment(queryClient: QueryClient, comment: StudioComment) {
  patchDetail(queryClient, comment.studioProjectId, (detail) => ({
    ...detail,
    comments: detail.comments.some((entry) => entry.id === comment.id)
      ? detail.comments.map((entry) => (entry.id === comment.id ? comment : entry))
      : [...detail.comments, comment],
  }));
}

export function useCreateComment(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStudioCommentRequest) =>
      api.request("studio.comments.create", { params: { id: projectId }, body }),
    onSuccess: (comment) => storeComment(queryClient, comment),
  });
}

/** Resolves or reopens a comment. */
export function useResolveComment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "resolve" | "reopen" }) =>
      api.request(action === "resolve" ? "studio.comments.resolve" : "studio.comments.reopen", {
        params: { id },
      }),
    onSuccess: (comment) => storeComment(queryClient, comment),
  });
}

/** Links or unlinks a Library item as the project's output. The page reads its items again. */
export function useLinkItem(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, link }: { itemId: string; link: boolean }) =>
      api.request(link ? "studio.projects.linkItem" : "studio.projects.unlinkItem", {
        params: { id: projectId, itemId },
      }),
    onSuccess: (project) => {
      storeProject(queryClient, project);
      void queryClient.invalidateQueries({ queryKey: studioKeys.detail(projectId) });
    },
  });
}

/**
 * A new Library idea with the project's title and brief as its pitch, linked as an output. Given
 * a `pitch` (a script's text, "New idea from this script"), that is the pitch instead.
 */
export function useNewIdeaFromProject(project: StudioProject) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (pitch?: string) => {
      const body = (pitch ?? project.brief)?.slice(0, CONTENT_PITCH_MAX_LENGTH);
      const detail = await api.request("content.create", {
        params: { workspaceId: project.workspaceId },
        body: { title: project.title, ...(body ? { pitch: body } : {}) },
      });
      return api.request("studio.projects.linkItem", {
        params: { id: project.id, itemId: detail.item.id },
      });
    },
    onSuccess: (next) => {
      storeProject(queryClient, next);
      void queryClient.invalidateQueries({ queryKey: studioKeys.detail(project.id) });
    },
  });
}

/**
 * "Send to Library": a draft Library item from a video or image artifact, on the same stored
 * file, linked to the project. Nothing is scheduled; the caller opens the item.
 */
export function useSendToLibrary(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      artifactId,
      body,
    }: {
      artifactId: string;
      body: CreateStudioLibraryItemRequest;
    }) => api.request("studio.artifacts.toLibrary", { params: { id: artifactId }, body }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: studioKeys.detail(projectId) }),
  });
}

/** A stage review as the server answered it, in its project's list (newest first). */
export function storeReview(queryClient: QueryClient, review: StudioStageReview) {
  patchDetail(queryClient, review.studioProjectId, (detail) => {
    const others = detail.reviews.filter((entry) => entry.id !== review.id);
    const reviews = [review, ...others].sort(
      (a, b) => b.requestedAt.localeCompare(a.requestedAt) || b.round - a.round,
    );
    return { ...detail, reviews };
  });
}

/**
 * Approves a stage review or asks for changes (with a note). The project is read again: the
 * stage moved to done, or back to active with the note.
 */
export function useDecideReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      decision,
      note,
    }: {
      id: string;
      decision: "approve" | "changes";
      note?: string;
    }) =>
      decision === "approve"
        ? api.request("studio.reviews.approve", {
            params: { id },
            body: note ? { note } : {},
          })
        : api.request("studio.reviews.requestChanges", {
            params: { id },
            body: { note: note ?? "" },
          }),
    onSuccess: (review) => {
      storeReview(queryClient, review);
      void queryClient.invalidateQueries({ queryKey: studioKeys.detail(review.studioProjectId) });
    },
  });
}

/** Asks for a stage review from the app (the producer usually asks over MCP). */
export function useRequestReview(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RequestStudioReviewInput) =>
      api.request("studio.reviews.request", { params: { id: projectId }, body }),
    onSuccess: (review) => {
      storeReview(queryClient, review);
      void queryClient.invalidateQueries({ queryKey: studioKeys.detail(projectId) });
    },
  });
}
