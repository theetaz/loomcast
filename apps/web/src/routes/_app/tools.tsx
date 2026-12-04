import { createFileRoute } from "@tanstack/react-router";
import { redirectCatalogueIntoWorkspace } from "@/features/skills/scope";
import { ToolsCatalogue } from "@/features/tools/ToolsCatalogue";
import { useTitle } from "@/lib/use-title";

/** The tools catalogue across every workspace; inside a workspace's scope it opens that one's. */
export const Route = createFileRoute("/_app/tools")({
  beforeLoad: ({ context, location }) =>
    redirectCatalogueIntoWorkspace(context.queryClient, location, "/studio/tools"),
  staticData: { breadcrumb: "Tools" },
  component: ToolsPage,
});

function ToolsPage() {
  useTitle("Tools");
  return <ToolsCatalogue />;
}
