import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";
import {
  formatCount,
  handleText,
  postTitle,
  RESEARCH_PLATFORM_LABELS,
} from "@/features/research/posts/format";
import { ExtractPill, OutlierBadge, PostCover } from "@/features/research/posts/PostBits";
import { postDetailQueryOptions, storePost } from "@/features/research/posts/queries";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";
import { useLiveEvent } from "@/lib/live";
import { chatCard, chatCardLink } from "./cardStyles";

/**
 * A research post in the chat thread: its cover (or its kind's icon when it has none), its first
 * line, page, views, outlier and where its extraction stands, kept live by
 * `research.post.updated`, with a link to the post's page.
 */
export function PostCard({ videoId }: { videoId: string }) {
  const queryClient = useQueryClient();
  const workspace = useOptionalWorkspaceParam();
  const query = useQuery(postDetailQueryOptions(videoId));
  useLiveEvent("research.post.updated", ({ payload }) => {
    if (payload.post.id === videoId) storePost(queryClient, payload.post);
  });

  if (query.isError) {
    return (
      <p className="rounded-lg bg-card px-3 py-2 text-small text-muted-foreground ring-1 ring-border">
        A research post that can no longer be read.
      </p>
    );
  }

  const post = query.data?.post;
  return (
    <section aria-label="Research post" data-slot="research-post-card" className={chatCard}>
      {post ? (
        <PostCover post={post} className="w-12" />
      ) : (
        <Skeleton aria-hidden="true" className="aspect-[4/5] w-12 shrink-0 rounded-md" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {post ? (
          <>
            <p className="truncate font-medium text-body text-foreground">{postTitle(post)}</p>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-muted-foreground">
              <span className="min-w-0 truncate">
                {handleText(post.handle, post.platform)} · {RESEARCH_PLATFORM_LABELS[post.platform]}
              </span>
              <span className="tnum">{formatCount(post.views)} views</span>
              <OutlierBadge post={post} />
            </p>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <ExtractPill post={post} className="text-small" />
              {workspace ? (
                <Link
                  to="/w/$workspace/research/posts/$videoId"
                  params={{ workspace, videoId }}
                  className={chatCardLink}
                >
                  Open post
                  <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
                </Link>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <Skeleton aria-hidden="true" className="h-5 w-2/3" />
            <Skeleton aria-hidden="true" className="h-4 w-1/2" />
            <Skeleton aria-hidden="true" className="h-5 w-1/3" />
          </>
        )}
      </div>
    </section>
  );
}
