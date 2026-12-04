import { createFileRoute } from "@tanstack/react-router";
import { ToolsCatalogue } from "@/features/tools/ToolsCatalogue";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/studio/tools")({
  staticData: { breadcrumb: "Tools" },
  component: StudioToolsPage,
});

/** Studio > Tools: every command production uses, with this workspace's use of each. */
function StudioToolsPage() {
  return (
    <WorkspacePage title="Tools">
      {(workspace) => <ToolsCatalogue key={workspace.id} workspace={workspace} />}
    </WorkspacePage>
  );
}
