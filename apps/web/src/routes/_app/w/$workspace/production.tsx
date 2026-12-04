import type { Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { z } from "zod";
import { ProductionBoard } from "@/features/production/ProductionBoard";
import { NewProjectDialog } from "@/features/studio-projects/NewProjectDialog";
import { ProjectsHeader } from "@/features/studio-projects/ProjectsHeader";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";
import { focusParam } from "@/lib/use-focus-item";

/** `focus`: a card to point out when the board opens (after a request for changes). */
const ProductionSearchSchema = z.object({ focus: focusParam });

export const Route = createFileRoute("/_app/w/$workspace/production")({
  validateSearch: ProductionSearchSchema,
  staticData: { breadcrumb: "Board" },
  component: ProductionPage,
});

function NewProjectButton({ workspace }: { workspace: Workspace }) {
  return (
    <NewProjectDialog workspaceId={workspace.id}>
      <Button>
        <PlusIcon aria-hidden="true" />
        New project
      </Button>
    </NewProjectDialog>
  );
}

/**
 * The Production board as the Board tab of Studio > Projects, at its old address: where each
 * video is in the making, step by step, as its producer reports it.
 */
function ProductionPage() {
  const { focus } = Route.useSearch();
  return (
    <WorkspacePage title="Board">
      {(workspace) => (
        <ProjectsHeader
          workspace={workspace}
          tab="board"
          actions={
            workspace.status === "active" ? <NewProjectButton workspace={workspace} /> : null
          }
        >
          <ProductionBoard key={workspace.id} workspaceId={workspace.id} focus={focus} />
        </ProjectsHeader>
      )}
    </WorkspacePage>
  );
}
