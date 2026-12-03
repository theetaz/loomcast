import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { PageHeader } from "@/components/PageHeader";
import { ReviewQueue } from "@/features/review-queue/ReviewQueue";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";
import { pageParam, sizeParam } from "@/lib/page-search";

/** The queue's page and rows per page; defaults stay out of the address. */
const ReviewSearchSchema = z.object({ page: pageParam, size: sizeParam });

export const Route = createFileRoute("/_app/w/$workspace/review")({
  validateSearch: ReviewSearchSchema,
  staticData: { breadcrumb: "Review" },
  component: ReviewPage,
});

function ReviewPage() {
  const search = Route.useSearch();
  return (
    <WorkspacePage title="Review">
      {(workspace) => (
        <>
          <PageHeader
            title="Review"
            description="Videos waiting for your decision, the nearest publishing date first."
          />
          <ReviewQueue key={workspace.id} workspaceId={workspace.id} search={search} />
        </>
      )}
    </WorkspacePage>
  );
}
