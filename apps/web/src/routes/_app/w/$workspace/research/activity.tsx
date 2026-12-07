import { createFileRoute } from "@tanstack/react-router";
import { ActivityTab } from "@/features/research/activity/ActivityTab";
import { BudgetsCard } from "@/features/research/settings/Budgets";
import { ResearchShell } from "@/features/research/shell/ResearchShell";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/research/activity")({
  staticData: { breadcrumb: "Activity" },
  component: ActivityRoute,
});

/** Research > Activity: budgets, the feed of what happened, and the tasks with their Macs. */
function ActivityRoute() {
  return (
    <WorkspacePage title="Research activity">
      {(workspace) => (
        <ResearchShell workspace={workspace} tab="activity">
          <ActivityTab workspace={workspace} banner={<BudgetsCard workspaceId={workspace.id} />} />
        </ResearchShell>
      )}
    </WorkspacePage>
  );
}
