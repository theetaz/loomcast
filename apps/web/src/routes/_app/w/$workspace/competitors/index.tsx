import { createFileRoute, redirect } from "@tanstack/react-router";
import { competitorsListTarget } from "@/features/research/page/legacy";

/** Competitors became Research: the old list opens Research > Pages, keeping search and hash. */
export const Route = createFileRoute("/_app/w/$workspace/competitors/")({
  beforeLoad: ({ params, location }) => {
    throw redirect({ href: competitorsListTarget(params.workspace, location), replace: true });
  },
});
