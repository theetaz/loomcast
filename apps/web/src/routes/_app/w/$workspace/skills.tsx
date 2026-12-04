import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { WorkspaceSkills } from "@/features/skills/WorkspaceSkills";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/skills")({
  staticData: { breadcrumb: "Skills & tools" },
  component: WorkspaceSkillsPage,
});

/** What this workspace's videos were made with, opened by Studio > Skills until its catalogue. */
function WorkspaceSkillsPage() {
  return (
    <WorkspacePage title="Skills & tools">
      {(workspace) => (
        <>
          <PageHeader
            title="Skills & tools"
            description="The skills and tools this workspace's videos were made with, as their producers report them."
          />
          <WorkspaceSkills key={workspace.id} workspaceId={workspace.id} />
        </>
      )}
    </WorkspacePage>
  );
}
