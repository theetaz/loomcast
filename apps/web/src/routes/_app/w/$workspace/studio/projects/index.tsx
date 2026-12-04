import type { Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { NewProjectDialog } from "@/features/studio-projects/NewProjectDialog";
import { ProjectsHeader } from "@/features/studio-projects/ProjectsHeader";
import { ProjectsList } from "@/features/studio-projects/ProjectsList";
import { ProjectsSearchSchema } from "@/features/studio-projects/search";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/studio/projects/")({
  validateSearch: ProjectsSearchSchema,
  component: ProjectsPage,
});

function NewProjectButton({ workspace, variant }: { workspace: Workspace; variant?: "outline" }) {
  return (
    <NewProjectDialog workspaceId={workspace.id}>
      <Button variant={variant}>
        <PlusIcon aria-hidden="true" />
        New project
      </Button>
    </NewProjectDialog>
  );
}

/** Studio > Projects: every production of the workspace, from a base idea to a scheduled post. */
function ProjectsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { workspace: workspaceParam } = Route.useParams();
  // `new=1` (with an optional `skill`) opens New project once, then leaves the address.
  const [opened, setOpened] = useState(() => (search.new ? { skill: search.skill ?? null } : null));
  const linked = search.new !== undefined || search.skill !== undefined;
  useEffect(() => {
    if (!linked) return;
    void navigate({
      search: ({ new: _new, skill: _skill, ...rest }) => rest,
      replace: true,
    });
  }, [linked, navigate]);
  return (
    <WorkspacePage title="Projects">
      {(workspace) => {
        const active = workspace.status === "active";
        return (
          <ProjectsHeader
            workspace={workspace}
            tab="projects"
            actions={active ? <NewProjectButton workspace={workspace} /> : null}
          >
            <ProjectsList
              key={workspace.id}
              workspaceId={workspace.id}
              search={search}
              onSearchChange={(next) => void navigate({ search: next, replace: true })}
              emptyAction={
                active ? <NewProjectButton workspace={workspace} variant="outline" /> : null
              }
              renderTitle={(project) => (
                <Link
                  to="/w/$workspace/studio/projects/$projectId"
                  params={{ workspace: workspaceParam, projectId: project.id }}
                  className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {project.title}
                </Link>
              )}
            />
            {opened && active ? (
              <NewProjectDialog
                workspaceId={workspace.id}
                open
                onOpenChange={(open) => {
                  if (!open) setOpened(null);
                }}
                {...(opened.skill ? { skill: { name: opened.skill, version: null } } : {})}
              />
            ) : null}
          </ProjectsHeader>
        );
      }}
    </WorkspacePage>
  );
}
