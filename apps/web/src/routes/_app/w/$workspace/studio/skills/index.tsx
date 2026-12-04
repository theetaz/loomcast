import { createFileRoute } from "@tanstack/react-router";
import { SkillsCatalogue } from "@/features/skills/SkillsCatalogue";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/studio/skills/")({
  component: StudioSkillsPage,
});

/** Studio > Skills: what each skill produces, with this workspace's usage and samples. */
function StudioSkillsPage() {
  return (
    <WorkspacePage title="Skills">
      {(workspace) => <SkillsCatalogue key={workspace.id} workspace={workspace} />}
    </WorkspacePage>
  );
}
