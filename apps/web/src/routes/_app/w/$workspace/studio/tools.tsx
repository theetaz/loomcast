import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { WorkspaceSkills } from "@/features/skills/WorkspaceSkills";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/studio/tools")({
  staticData: { breadcrumb: "Tools" },
  component: StudioToolsPage,
});

/** Studio > Tools: the tools this workspace's reports named. */
function StudioToolsPage() {
  return (
    <WorkspacePage title="Tools">
      {(workspace) => (
        <>
          <PageHeader
            title="Tools"
            description="Every tool production uses, with its commands and what each does."
          />
          <WorkspaceSkills key={workspace.id} workspaceId={workspace.id} only="tools" />
        </>
      )}
    </WorkspacePage>
  );
}
