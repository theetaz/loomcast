import { createFileRoute } from "@tanstack/react-router";
import { ResearchShell } from "@/features/research/shell/ResearchShell";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/research/activity")({
  staticData: { breadcrumb: "Activity" },
  component: ActivityRoute,
});

/** Research > Activity: listing and extraction tasks, each with its Mac. */
function ActivityRoute() {
  return (
    <WorkspacePage title="Research activity">
      {(workspace) => (
        <ResearchShell workspace={workspace} tab="activity">
          {null}
        </ResearchShell>
      )}
    </WorkspacePage>
  );
}
