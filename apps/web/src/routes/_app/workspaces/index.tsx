import { Button } from "@loomcast/ui/components/button";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useEffect } from "react";
import { z } from "zod";
import { PageHeader } from "@/components/PageHeader";
import { rememberAllWorkspaces } from "@/features/workspace/home";
import { NewWorkspaceDialog } from "@/features/workspaces/NewWorkspaceDialog";
import { WorkspaceList } from "@/features/workspaces/WorkspaceList";
import { useTitle } from "@/lib/use-title";

/** `?archived=true` shows the archived workspaces too. */
const workspacesSearchSchema = z.object({
  archived: z.boolean().optional().catch(undefined),
});

export const Route = createFileRoute("/_app/workspaces/")({
  validateSearch: workspacesSearchSchema,
  component: WorkspacesPage,
});

function WorkspacesPage() {
  useTitle("All workspaces");
  useEffect(() => rememberAllWorkspaces(), []);
  const { archived = false } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <>
      <PageHeader
        title="All workspaces"
        description="Each workspace has its own channels, calendar, library and research. Everyone signed in sees every workspace."
        actions={
          <NewWorkspaceDialog>
            <Button>
              <PlusIcon aria-hidden="true" />
              New workspace
            </Button>
          </NewWorkspaceDialog>
        }
      />
      <WorkspaceList
        showArchived={archived}
        onShowArchivedChange={(show) =>
          void navigate({ search: show ? { archived: true } : {}, replace: true })
        }
      />
    </>
  );
}
