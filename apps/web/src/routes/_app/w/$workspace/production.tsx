import { createFileRoute } from "@tanstack/react-router";
import { VideosHeader } from "@/features/library/VideosHeader";
import { ProductionBoard } from "@/features/production/ProductionBoard";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/production")({
  staticData: { breadcrumb: "Production" },
  component: ProductionPage,
});

/** Videos' Production tab. */
function ProductionPage() {
  return (
    <WorkspacePage title="Production">
      {(workspace) => (
        <VideosHeader workspace={workspace} tab="production">
          <ProductionBoard key={workspace.id} workspaceId={workspace.id} />
        </VideosHeader>
      )}
    </WorkspacePage>
  );
}
