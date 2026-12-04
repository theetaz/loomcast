import { IdSchema } from "@loomcast/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { DraftCrumb } from "@/features/skill-drafts/DraftCrumb";
import { DraftPage } from "@/features/skill-drafts/DraftPage";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/studio/skills/drafts/$draftId")({
  staticData: { breadcrumb: (params) => <DraftCrumb id={params.draftId ?? ""} /> },
  component: SkillDraftRoute,
});

/** One skill draft: its files, the server's checks, and the way to publish it. */
function SkillDraftRoute() {
  const { draftId } = Route.useParams();
  return (
    <WorkspacePage title={null}>
      {(workspace) => (
        <DraftPage
          key={draftId}
          workspace={workspace}
          draftId={IdSchema.safeParse(draftId).success ? draftId : null}
        />
      )}
    </WorkspacePage>
  );
}
