import { createFileRoute } from "@tanstack/react-router";
import { SkillsCatalogue } from "@/features/skills/SkillsCatalogue";
import { WorkspaceSkills } from "@/features/skills/WorkspaceSkills";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/studio/skills/")({
  component: StudioSkillsPage,
});

/** Studio > Skills: the catalogue, and the skills this workspace's reports named. */
function StudioSkillsPage() {
  return (
    <WorkspacePage title="Skills">
      {(workspace) => (
        <>
          <SkillsCatalogue />
          <WorkspaceSkills key={workspace.id} workspaceId={workspace.id} only="skills" />
        </>
      )}
    </WorkspacePage>
  );
}
