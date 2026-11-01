import { createFileRoute } from "@tanstack/react-router";
import { VisualStudioIndex } from "@/features/visual-studio/VisualStudioIndex";
import { useTitle } from "@/lib/use-title";

export const Route = createFileRoute("/_app/visual-studio/")({
  component: VisualStudioIndexPage,
});

function VisualStudioIndexPage() {
  useTitle("Visual Studio");
  return <VisualStudioIndex />;
}
