import { createFileRoute } from "@tanstack/react-router";
import { IdeasTab } from "@/features/research/ideas/IdeasTab";
import { IdeasSearchSchema } from "@/features/research/ideas/search";
import { AddPageButton } from "@/features/research/pages/PagesTab";
import { ResearchShell } from "@/features/research/shell/ResearchShell";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/research/")({
  validateSearch: IdeasSearchSchema,
  component: IdeasRoute,
});

/** Research > Ideas, where Research opens: today's best ideas for the next videos. */
function IdeasRoute() {
  const { day } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <WorkspacePage title="Research">
      {(workspace) => (
        <ResearchShell
          workspace={workspace}
          tab="ideas"
          actions={
            workspace.status === "active" ? <AddPageButton workspaceId={workspace.id} /> : null
          }
        >
          <IdeasTab
            workspace={workspace}
            day={day ?? null}
            onDay={(next) =>
              void navigate({
                search: (prev) => ({ ...prev, day: next ?? undefined }),
                replace: true,
              })
            }
            addPage={<AddPageButton workspaceId={workspace.id} variant="outline" />}
          />
        </ResearchShell>
      )}
    </WorkspacePage>
  );
}
