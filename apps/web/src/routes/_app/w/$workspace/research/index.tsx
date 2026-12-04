import { createFileRoute } from "@tanstack/react-router";
import { LandscapeTab } from "@/features/research/landscape/LandscapeTab";
import { ResearchShell } from "@/features/research/shell/ResearchShell";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/research/")({
  component: LandscapeRoute,
});

/** Research > Landscape: the map of pages, "Study first" and what changed this week. */
function LandscapeRoute() {
  return (
    <WorkspacePage title="Research">
      {(workspace) => (
        <ResearchShell workspace={workspace} tab="landscape">
          <LandscapeTab workspace={workspace} />
        </ResearchShell>
      )}
    </WorkspacePage>
  );
}
