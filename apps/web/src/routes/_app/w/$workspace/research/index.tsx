import { createFileRoute } from "@tanstack/react-router";
import { IdeasTab } from "@/features/research/ideas/IdeasTab";
import { AddPageButton } from "@/features/research/pages/PagesTab";
import { ResearchShell } from "@/features/research/shell/ResearchShell";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/research/")({
  component: IdeasRoute,
});

/** Research > Ideas, where Research opens: today's best ideas for the next videos. */
function IdeasRoute() {
  return (
    <WorkspacePage title="Research">
      {(workspace) => (
        <ResearchShell
          workspace={workspace}
          tab="ideas"
          actions={
            workspace.status === "active" ? <AddPageButton workspaceId={workspace.id} /> : null
          }
        >
          <IdeasTab
            workspace={workspace}
            addPage={<AddPageButton workspaceId={workspace.id} variant="outline" />}
          />
        </ResearchShell>
      )}
    </WorkspacePage>
  );
}
