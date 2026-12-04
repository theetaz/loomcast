import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { PostsPage } from "@/features/research/posts/PostsPage";
import { PostsSearchSchema } from "@/features/research/posts/search";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/research/posts/")({
  validateSearch: PostsSearchSchema,
  component: PostsRoute,
});

/** Research > Posts: every listed post of the pages the workspace tracks. */
function PostsRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { workspace: workspaceParam } = Route.useParams();
  return (
    <WorkspacePage title="Research posts">
      {(workspace) => (
        <>
          <PageHeader
            title="Posts"
            description="Every post listed from the pages you track. We keep the link and the numbers, not the video."
          />
          <PostsPage
            key={workspace.id}
            workspaceId={workspace.id}
            workspaceParam={workspaceParam}
            search={search}
            onSearchChange={(next) => void navigate({ search: next, replace: true })}
            readOnly={workspace.status !== "active"}
          />
        </>
      )}
    </WorkspacePage>
  );
}
