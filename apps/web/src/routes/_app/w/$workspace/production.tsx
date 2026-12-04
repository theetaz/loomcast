import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { PageHeader } from "@/components/PageHeader";
import { ProductionBoard } from "@/features/production/ProductionBoard";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";
import { focusParam } from "@/lib/use-focus-item";

/** `focus`: a card to point out when the board opens (after a request for changes). */
const ProductionSearchSchema = z.object({ focus: focusParam });

export const Route = createFileRoute("/_app/w/$workspace/production")({
  validateSearch: ProductionSearchSchema,
  staticData: { breadcrumb: "Production" },
  component: ProductionPage,
});

/** The Production board, opened by Projects until it becomes the projects list's Board tab. */
function ProductionPage() {
  const { focus } = Route.useSearch();
  return (
    <WorkspacePage title="Production">
      {(workspace) => (
        <>
          <PageHeader
            title="Production"
            description="Where each video is in the making, step by step, as its producer reports it."
          />
          <ProductionBoard key={workspace.id} workspaceId={workspace.id} focus={focus} />
        </>
      )}
    </WorkspacePage>
  );
}
