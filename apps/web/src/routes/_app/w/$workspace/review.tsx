import { IdSchema } from "@loomcast/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { PageHeader } from "@/components/PageHeader";
import { ApprovalsInbox, type ReviewTab } from "@/features/approvals/ApprovalsInbox";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";
import { pageParam, sizeParam } from "@/lib/page-search";

/**
 * The open tab (To review stays out of the address), its page and rows per page, and the video
 * open in the quick-look player.
 */
const ReviewSearchSchema = z.object({
  tab: z.enum(["missed"]).optional().catch(undefined),
  page: pageParam,
  size: sizeParam,
  watch: IdSchema.optional().catch(undefined),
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
  // Opening the player pushes, so Back closes it; stepping and closing replace.
  const watch = (itemId: string | null, replace: boolean) =>
    void navigate({
      search: (prev) => ({ ...prev, watch: itemId ?? undefined }),
      replace,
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
            onWatch={watch}
          />
        </>
      )}
    </WorkspacePage>
  );
}
