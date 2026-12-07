import { createFileRoute } from "@tanstack/react-router";
import { LandscapeTab } from "@/features/research/landscape/LandscapeTab";
import { AddPageButton } from "@/features/research/pages/PagesTab";
import { ResearchShell } from "@/features/research/shell/ResearchShell";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/research/landscape")({
  staticData: { breadcrumb: "Landscape" },
  component: LandscapeRoute,
});

/** Research > Landscape: the map of pages beside today's ideas and what moved this week. */
function LandscapeRoute() {
  return (
    <WorkspacePage title="Research">
      {(workspace) => (
        <ResearchShell
          workspace={workspace}
          tab="landscape"
          actions={
            workspace.status === "active" ? <AddPageButton workspaceId={workspace.id} /> : null
          }
        >
          <LandscapeTab
            workspace={workspace}
            addPage={<AddPageButton workspaceId={workspace.id} variant="outline" />}
          />
        </ResearchShell>
      )}
    </WorkspacePage>
  );
}
