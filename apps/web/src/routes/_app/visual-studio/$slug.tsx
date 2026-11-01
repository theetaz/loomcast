import { createFileRoute } from "@tanstack/react-router";
import { EXTRA_PAGES, sceneType } from "@/features/visual-studio/scenes";
import { VisualStudioPage } from "@/features/visual-studio/VisualStudioPage";

function titleOf(slug: string): string {
  if (slug === EXTRA_PAGES.overview.slug) return EXTRA_PAGES.overview.title;
  if (slug === EXTRA_PAGES.finishedEdit.slug) return "Finished edit";
  return sceneType(slug)?.title ?? "Scene";
}

export const Route = createFileRoute("/_app/visual-studio/$slug")({
  staticData: { breadcrumb: (params) => titleOf(params.slug ?? "") },
  component: VisualStudioSlugPage,
});

function VisualStudioSlugPage() {
  const { slug } = Route.useParams();
  return <VisualStudioPage slug={slug} />;
}
