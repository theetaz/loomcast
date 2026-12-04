import { IdSchema } from "@loomcast/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { ProjectCrumb } from "@/features/studio-projects/ProjectCrumb";
import { ProjectPage } from "@/features/studio-projects/ProjectPage";
import { ProjectSearchSchema } from "@/features/studio-projects/search";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/studio/projects/$projectId")({
  validateSearch: ProjectSearchSchema,
  staticData: { breadcrumb: (params) => <ProjectCrumb id={params.projectId ?? ""} /> },
  component: ProjectRoute,
});

/** One project: its brief, stage strip, sources and runs, outputs, notes and discussion. */
function ProjectRoute() {
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <WorkspacePage title={null}>
      {(workspace) => (
        <ProjectPage
          key={projectId}
          workspace={workspace}
          projectId={IdSchema.safeParse(projectId).success ? projectId : null}
          search={search}
          onSearchChange={(next) => void navigate({ search: next, replace: true })}
        />
      )}
    </WorkspacePage>
  );
}
