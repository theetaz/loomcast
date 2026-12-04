import { createFileRoute, redirect } from "@tanstack/react-router";
import { competitorTarget } from "@/features/research/page/legacy";

/** An old competitor scan opens its research page with the scan read-only beside it. */
export const Route = createFileRoute("/_app/w/$workspace/competitors/$competitorId/scans/$scanId")({
  beforeLoad: async ({ params, location, context }) => {
    throw redirect({
      href: await competitorTarget(
        context.queryClient,
        params.workspace,
        params.competitorId,
        location,
        params.scanId,
      ),
      replace: true,
    });
  },
});
