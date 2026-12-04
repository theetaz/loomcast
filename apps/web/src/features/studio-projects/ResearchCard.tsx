import type { ResearchPost } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { TelescopeIcon } from "lucide-react";
import { useId } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import {
  handleText,
  isBreakout,
  plural,
  postTitle,
  RESEARCH_PLATFORM_LABELS,
} from "@/features/research/posts/format";
import { PathLink, researchPostsHref } from "@/features/research/posts/links";
import { ExtractPill, OutlierBadge, PostCover } from "@/features/research/posts/PostBits";
import { PostTitleLink } from "@/features/research/posts/PostsTable";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";
import { api } from "@/lib/api";

/** The research a project started from and the most relevant others (`studio.projects.research`). */
export function projectResearchQueryOptions(projectId: string) {
  return queryOptions({
    queryKey: ["research", "project", projectId] as const,
    queryFn: ({ signal }) =>
      api.request("studio.projects.research", { params: { id: projectId }, signal }),
  });
}

/**
 * The Research card of a project's Outputs tab: the research posts the project started from and
 * up to five related ones, each opening its post page.
 */
export function ResearchCard({ projectId }: { projectId: string }) {
  const workspace = useOptionalWorkspaceParam();
  const query = useQuery(projectResearchQueryOptions(projectId));
  const data = query.data;
  const count = data ? data.inspiredBy.length : null;

  return (
    <SectionCard
      title="Research"
      note={
        count === null ? undefined : count === 0 ? "No posts yet" : plural(count, "post", "posts")
      }
      flush
    >
      {query.isPending ? (
        <ul aria-hidden="true" className="flex flex-col">
          {[0, 1].map((key) => (
            <li
              key={key}
              className="flex items-center gap-3 border-divider border-b px-(--card-pad) py-2.5 last:border-b-0"
            >
              <Skeleton className="aspect-[4/5] w-9 rounded-md" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-4 w-56 max-w-full" />
                <Skeleton className="h-3 w-32" />
              </div>
            </li>
          ))}
        </ul>
      ) : query.isError || !data ? (
        <ErrorState
          size="compact"
          title="Couldn't load the research"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : data.inspiredBy.length === 0 && data.related.length === 0 ? (
        <EmptyState
          size="compact"
          icon={TelescopeIcon}
          title="No research yet"
          description="Start a project from a research post and the post, its breakdown and its keyframes come along."
          action={
            workspace ? (
              <Button variant="outline" asChild>
                <PathLink href={researchPostsHref(workspace)}>Browse research posts</PathLink>
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="flex flex-col">
          {data.inspiredBy.length > 0 ? (
            <PostRows label="Started from" posts={data.inspiredBy} workspace={workspace} />
          ) : null}
          {data.related.length > 0 ? (
            <PostRows label="Related" posts={data.related} workspace={workspace} />
          ) : null}
        </div>
      )}
    </SectionCard>
  );
}

function PostRows({
  label,
  posts,
  workspace,
}: {
  label: string;
  posts: readonly ResearchPost[];
  workspace: string | null;
}) {
  const id = useId();
  return (
    <div className="flex flex-col">
      <h3 id={id} className="px-(--card-pad) pt-1 pb-1.5 text-muted-foreground text-small">
        {label}
      </h3>
      <ul aria-labelledby={id} className="flex flex-col">
        {posts.map((post) => (
          <li
            key={post.id}
            className="flex items-center gap-3 border-divider border-t px-(--card-pad) py-2.5"
          >
            <PostCover post={post} className="w-9" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              {workspace ? (
                <PostTitleLink post={post} workspace={workspace} className="truncate text-body" />
              ) : (
                <span className="truncate font-medium text-body">{postTitle(post)}</span>
              )}
              <span className="truncate text-muted-foreground text-small">
                {handleText(post.handle, post.platform)} · {RESEARCH_PLATFORM_LABELS[post.platform]}
                {isBreakout(post) ? " · breakout" : ""}
              </span>
            </div>
            <OutlierBadge post={post} />
            <ExtractPill post={post} className="max-sm:hidden" />
          </li>
        ))}
      </ul>
    </div>
  );
}
