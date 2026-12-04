import { createFileRoute } from "@tanstack/react-router";
import { SkillsCatalogue } from "@/features/skills/SkillsCatalogue";
import { redirectCatalogueIntoWorkspace } from "@/features/skills/scope";
import { useTitle } from "@/lib/use-title";

/** The catalogue across every workspace; inside a workspace's scope it opens that one's. */
export const Route = createFileRoute("/_app/skills/")({
  beforeLoad: ({ context, location }) =>
    redirectCatalogueIntoWorkspace(context.queryClient, location, "/studio/skills"),
  component: SkillsIndexPage,
});

function SkillsIndexPage() {
  useTitle("Skills");
  return <SkillsCatalogue />;
}
