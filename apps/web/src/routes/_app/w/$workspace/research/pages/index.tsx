import { createFileRoute } from "@tanstack/react-router";
import { ResearchShell } from "@/features/research/shell/ResearchShell";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/research/pages/")({
  component: PagesRoute,
});

/** Research > Pages: every page as a table. */
function PagesRoute() {
  return (
    <WorkspacePage title="Research pages">
      {(workspace) => (
        <ResearchShell workspace={workspace} tab="pages">
          {null}
        </ResearchShell>
      )}
    </WorkspacePage>
  );
}
