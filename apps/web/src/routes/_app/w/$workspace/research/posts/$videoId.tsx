import { IdSchema } from "@loomcast/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { PostCrumb } from "@/features/research/post/PostCrumb";
import { PostPage } from "@/features/research/post/PostPage";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/research/posts/$videoId")({
  staticData: { breadcrumb: (params) => <PostCrumb id={params.videoId ?? ""} /> },
  component: PostRoute,
});

/** One research post: what we know of how it was made, never the video. */
function PostRoute() {
  const { workspace: workspaceParam, videoId } = Route.useParams();
  return (
    <WorkspacePage title={null}>
      {(workspace) => (
        <PostPage
          key={videoId}
          workspace={workspace}
          workspaceParam={workspaceParam}
          videoId={IdSchema.safeParse(videoId).success ? videoId : null}
        />
      )}
    </WorkspacePage>
  );
}
