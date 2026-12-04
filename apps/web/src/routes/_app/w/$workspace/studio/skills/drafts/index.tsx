import { createFileRoute } from "@tanstack/react-router";
import { CreateSkillDraftDialog } from "@/features/skill-drafts/CreateSkillDraftDialog";
import { DraftsList } from "@/features/skill-drafts/DraftsList";
import { SkillDraftsSearchSchema } from "@/features/skill-drafts/search";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/studio/skills/drafts/")({
  validateSearch: SkillDraftsSearchSchema,
  component: SkillDraftsPage,
});

/**
 * Studio > Skills > Drafts: skills drafted from a project's analysis, waiting for review.
 * `?project=<id>&run=<id>` opens "Create a skill from this analysis" over the list.
 */
function SkillDraftsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <WorkspacePage title="Skill drafts">
      {(workspace) => (
        <DraftsList
          key={workspace.id}
          workspace={workspace}
          filter={search.status ?? "live"}
          onFilterChange={(status) =>
            void navigate({
              search: (current) => ({ ...current, status: status === "live" ? undefined : status }),
              replace: true,
            })
          }
          dialog={
            <CreateSkillDraftDialog
              workspace={workspace}
              projectId={search.project ?? null}
              runId={search.run ?? null}
              onClose={() =>
                void navigate({
                  search: (current) => ({ ...current, project: undefined, run: undefined }),
                  replace: true,
                })
              }
            />
          }
        />
      )}
    </WorkspacePage>
  );
}
