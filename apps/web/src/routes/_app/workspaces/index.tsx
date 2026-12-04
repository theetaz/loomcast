import { createFileRoute } from "@tanstack/react-router";
import {
  PortfolioSearchSchema,
  type PortfolioView,
  portfolioSearch,
  portfolioView,
} from "@/features/portfolio/model";
import { PortfolioPage } from "@/features/portfolio/PortfolioPage";

/** Every workspace at once. `?range=`, `?metric=`, `?sort=`, `?show=` and `?archived=` shape it. */
export const Route = createFileRoute("/_app/workspaces/")({
  validateSearch: PortfolioSearchSchema,
  component: WorkspacesPage,
});

function WorkspacesPage() {
  const view = portfolioView(Route.useSearch());
  const navigate = Route.useNavigate();
  const update = (change: Partial<PortfolioView>) =>
    void navigate({ search: portfolioSearch({ ...view, ...change }), replace: true });
  return <PortfolioPage view={view} onViewChange={update} />;
}
