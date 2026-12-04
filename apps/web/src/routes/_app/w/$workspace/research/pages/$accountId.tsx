import { IdSchema } from "@loomcast/contracts";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { PageCrumb } from "@/features/research/page/PageCrumb";
import { PageProfile } from "@/features/research/page/PageProfile";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

/** A research page's profile; the crumb names the page. */
export const Route = createFileRoute("/_app/w/$workspace/research/pages/$accountId")({
  beforeLoad: ({ params }) => {
    if (!IdSchema.safeParse(params.accountId).success) throw notFound();
  },
  staticData: { breadcrumb: (params) => <PageCrumb id={params.accountId ?? ""} /> },
  component: PageRoute,
});

function PageRoute() {
  const { accountId } = Route.useParams();
  return (
    <WorkspacePage title={null}>
      {(workspace) => <PageProfile key={accountId} workspace={workspace} pageId={accountId} />}
    </WorkspacePage>
  );
}
