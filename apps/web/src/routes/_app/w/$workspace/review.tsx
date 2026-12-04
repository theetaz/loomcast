import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { PageHeader } from "@/components/PageHeader";
import { ApprovalsInbox, type ReviewTab } from "@/features/approvals/ApprovalsInbox";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";
import { pageParam, sizeParam } from "@/lib/page-search";

/** The open tab (To review stays out of the address) and its page and rows per page. */
const ReviewSearchSchema = z.object({
  tab: z.enum(["missed"]).optional().catch(undefined),
  page: pageParam,
  size: sizeParam,
});

export const Route = createFileRoute("/_app/w/$workspace/review")({
  validateSearch: ReviewSearchSchema,
  staticData: { breadcrumb: "Review" },
  component: ReviewPage,
});

function ReviewPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  // A new tab starts on its first page, with the same rows per page; Back returns to the last tab.
  const changeTab = (tab: ReviewTab) =>
    void navigate({
      search: (prev) => ({ tab: tab === "missed" ? "missed" : undefined, size: prev.size }),
    });
  return (
    <WorkspacePage title="Review">
      {(workspace) => (
        <>
          <PageHeader
            title="Review"
            description="Approve videos or send them back before their slot. Posts that missed theirs wait under Missed posts."
          />
          <ApprovalsInbox
            key={workspace.id}
            workspaceId={workspace.id}
            search={search}
            onTabChange={changeTab}
          />
        </>
      )}
    </WorkspacePage>
  );
}
