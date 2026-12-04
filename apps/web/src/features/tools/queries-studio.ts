import type { CreateStudioRunRequest, CreateStudioSourceRequest } from "@loomcast/contracts";
import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";

// The few studio routes the Tools page's Run dialog uses: the workspace's active projects, one
// project's sources, and the writes that start a run. The project pages keep their own queries.

/** Most projects the Run dialog lists, newest change first. */
export const RUN_PROJECTS_LIMIT = 50;

export function activeProjectsQueryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: ["studio", "projects", "run-picker", workspaceId] as const,
    queryFn: ({ signal }) =>
      api.request("studio.projects.page", {
        params: { workspaceId },
        query: { status: "active", sort: "-updated", pageSize: RUN_PROJECTS_LIMIT },
        signal,
      }),
    select: (page) => page.items,
  });
}

export function projectSourcesQueryOptions(projectId: string) {
  return queryOptions({
    queryKey: ["studio", "project", projectId, "sources"] as const,
    queryFn: ({ signal }) =>
      api.request("studio.projects.get", { params: { id: projectId }, signal }),
    // Runnable tools take a link or an uploaded file.
    select: (detail) =>
      detail.sources.filter((source) => source.kind === "link" || source.kind === "upload"),
  });
}

export interface StartRunInput {
  workspaceId: string;
  /** An existing project, or the title of a new one. */
  project: { id: string } | { title: string };
  /** An existing source of the project, or a link to add. */
  source: { id: string } | { url: string } | null;
  run: Omit<CreateStudioRunRequest, "sourceId">;
}

/**
 * Creates the project and the source when they are new, then queues the run. A new project with a
 * link gets the link as its first source; the run starts on it. Returns the project's id.
 */
export async function startRun({ workspaceId, project, source, run }: StartRunInput) {
  let projectId: string;
  let sourceId: string | undefined;
  if ("id" in project) {
    projectId = project.id;
    if (source && "id" in source) sourceId = source.id;
    else if (source) {
      const body: CreateStudioSourceRequest = { url: source.url };
      sourceId = (await api.request("studio.sources.create", { params: { id: projectId }, body }))
        .id;
    }
  } else {
    const created = await api.request("studio.projects.create", {
      params: { workspaceId },
      body: {
        title: project.title,
        ...(source && "url" in source ? { source: { url: source.url } } : {}),
      },
    });
    projectId = created.id;
    if (source && "url" in source) {
      const detail = await api.request("studio.projects.get", { params: { id: projectId } });
      sourceId = detail.sources.find((entry) => entry.url !== null)?.id ?? detail.sources[0]?.id;
    }
  }
  await api.request("studio.runs.create", {
    params: { id: projectId },
    body: { ...run, ...(sourceId ? { sourceId } : {}) } as CreateStudioRunRequest,
  });
  return projectId;
}
