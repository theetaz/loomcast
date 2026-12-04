import { createFileRoute } from "@tanstack/react-router";
import { VideosHeader } from "@/features/library/VideosHeader";
import { WorkspaceSkills } from "@/features/skills/WorkspaceSkills";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/skills")({
  staticData: { breadcrumb: "Skills & tools" },
  component: WorkspaceSkillsPage,
});

/** Videos' Skills & tools tab. */
function WorkspaceSkillsPage() {
  return (
    <WorkspacePage title="Skills & tools">
      {(workspace) => (
        <VideosHeader workspace={workspace} tab="skills">
          <WorkspaceSkills key={workspace.id} workspaceId={workspace.id} />
        </VideosHeader>
      )}
    </WorkspacePage>
  );
}
