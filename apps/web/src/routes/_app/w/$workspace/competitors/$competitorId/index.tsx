import { createFileRoute, redirect } from "@tanstack/react-router";
import { competitorTarget } from "@/features/research/page/legacy";

/** An old competitor opens the research page it became, or Pages when it has none. */
export const Route = createFileRoute("/_app/w/$workspace/competitors/$competitorId/")({
  beforeLoad: async ({ params, location, context }) => {
    throw redirect({
      href: await competitorTarget(
        context.queryClient,
        params.workspace,
        params.competitorId,
        location,
      ),
      replace: true,
    });
  },
});
