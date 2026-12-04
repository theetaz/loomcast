import { IdSchema } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { Breakouts } from "@/features/research/page/Breakouts";
import { PageCrumb } from "@/features/research/page/PageCrumb";
import { PagePosts } from "@/features/research/page/PagePosts";
import { PageProfile } from "@/features/research/page/PageProfile";
import { ReportCard } from "@/features/research/page/ReportCard";
import { RefreshMenu, ScanNowButton } from "@/features/research/page/ScanControls";
import { ScanDialog } from "@/features/research/page/ScanDialog";
import { ShareCards } from "@/features/research/page/ShareCards";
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
      {(workspace) => (
        <PageProfile
          key={accountId}
          workspace={workspace}
          pageId={accountId}
          actions={(detail) =>
            workspace.status === "active" ? (
              <>
                <RefreshMenu page={detail.page} />
                <ScanNowButton page={detail.page} />
              </>
            ) : null
          }
        >
          {(detail) => (
            <>
              <Breakouts
                workspaceId={workspace.id}
                workspaceSlug={workspace.slug}
                pageId={detail.page.id}
              />
              <ShareCards detail={detail} />
              <PagePosts
                workspaceId={workspace.id}
                workspaceSlug={workspace.slug}
                pageId={detail.page.id}
              />
              <ReportCard
                entryId={detail.latestReportEntryId}
                workspaceSlug={workspace.slug}
                action={
                  workspace.status === "active" &&
                  detail.page.activeScan === null &&
                  detail.page.status !== "archived" ? (
                    <ScanDialog page={detail.page}>
                      <Button size="sm" variant="outline">
                        Write a new report
                      </Button>
                    </ScanDialog>
                  ) : null
                }
              />
            </>
          )}
        </PageProfile>
      )}
    </WorkspacePage>
  );
}
