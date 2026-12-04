import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { VideosHeader } from "@/features/library/VideosHeader";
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

/** Videos' Production tab. */
function ProductionPage() {
  const { focus } = Route.useSearch();
  return (
    <WorkspacePage title="Production">
      {(workspace) => (
        <VideosHeader workspace={workspace} tab="production">
          <ProductionBoard key={workspace.id} workspaceId={workspace.id} focus={focus} />
        </VideosHeader>
      )}
    </WorkspacePage>
  );
}
