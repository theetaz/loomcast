import { createFileRoute } from "@tanstack/react-router";
import { ProjectsHeader } from "@/features/studio-projects/ProjectsHeader";
import { ProjectsList } from "@/features/studio-projects/ProjectsList";
import { ProjectsSearchSchema } from "@/features/studio-projects/search";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/studio/projects/")({
  validateSearch: ProjectsSearchSchema,
  component: ProjectsPage,
});

/** Studio > Projects: every production of the workspace, from a base idea to a scheduled post. */
function ProjectsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <WorkspacePage title="Projects">
      {(workspace) => (
        <ProjectsHeader workspace={workspace} tab="projects">
          <ProjectsList
            key={workspace.id}
            workspaceId={workspace.id}
            search={search}
            onSearchChange={(next) => void navigate({ search: next, replace: true })}
          />
        </ProjectsHeader>
      )}
    </WorkspacePage>
  );
}
