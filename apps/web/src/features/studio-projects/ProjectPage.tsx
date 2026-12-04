import type { Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FolderXIcon } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { PageHeader } from "@/components/PageHeader";
import { isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import { projectQueryOptions } from "./queries";
import type { ProjectSearch } from "./search";
import { useStudioLive } from "./use-studio-live";

export interface ProjectPageProps {
  workspace: Workspace;
  /** Null when the address holds no valid id: the page says the project is not found. */
  projectId: string | null;
  search: ProjectSearch;
  onSearchChange: (next: ProjectSearch) => void;
}

/** A project's page: loading, not found and error states, then the project. */
export function ProjectPage({ workspace, projectId }: ProjectPageProps) {
  useStudioLive();
  const query = useQuery({ ...projectQueryOptions(projectId ?? ""), enabled: projectId !== null });
  useTitle(query.data ? `${query.data.project.title} · ${workspace.name}` : workspace.name);

  if (projectId === null || isApiError(query.error, 404)) {
    return <ProjectNotFound workspace={workspace} />;
  }
  if (query.isError && !query.data) {
    return (
      <PageState>
        <ErrorState
          title="Couldn't load this project"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </PageState>
    );
  }
  if (!query.data) return <ProjectPageSkeleton />;

  const { project } = query.data;
  return <PageHeader title={project.title} />;
}

function ProjectNotFound({ workspace }: { workspace: Workspace }) {
  return (
    <PageState>
      <h1 className="sr-only">Project not found</h1>
      <EmptyState
        icon={FolderXIcon}
        title="Project not found"
        description="It may have been removed, or the link points somewhere else."
        action={
          <Button asChild variant="outline">
            <Link to="/w/$workspace/studio/projects" params={{ workspace: workspace.slug }}>
              All projects
            </Link>
          </Button>
        }
      />
    </PageState>
  );
}

/** The page's placeholder: the header, the stage strip and the cards, at their loaded sizes. */
export function ProjectPageSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-(--grid-gap)">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-80 max-w-full" />
        <Skeleton className="h-4 w-56" />
      </div>
      <Skeleton className="h-10 w-full rounded-lg" />
      <Skeleton className="h-8 w-72" />
      <div className="grid gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex flex-col gap-(--grid-gap)">
          <Skeleton className="h-36 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
        <Skeleton className="hidden h-full min-h-96 rounded-xl lg:block" />
      </div>
    </div>
  );
}
