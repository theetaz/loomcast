import { createFileRoute } from "@tanstack/react-router";
import { ClocksSettings } from "@/features/clocks/ClocksSettings";
import { useTitle } from "@/lib/use-title";

export const Route = createFileRoute("/_app/settings/clocks")({
  staticData: { breadcrumb: "Clocks" },
  component: ClocksPage,
});

function ClocksPage() {
  useTitle("Clocks");
  return <ClocksSettings />;
}
