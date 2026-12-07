import type { ResearchPost } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import type { ReactNode } from "react";
import { RelativeTime } from "@/components/RelativeTime";
import { formatCount, handleText, POST_KIND_LABELS, RESEARCH_PLATFORM_LABELS } from "./format";
import { ExtractPill, OutlierBadge, PostCover } from "./PostBits";
import { PostTitleLink } from "./PostsTable";

/** Cards of one width that fill the row; every card in a row is as tall as the tallest. */
export const POST_GRID_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(min(12rem,100%),1fr))] items-stretch gap-4";

/**
 * Posts as cover cards: the stored 4:5 cover with the outlier on it, the title, the numbers and
 * the extraction. `select` and `action` are the bulk checkbox and the card's Extract.
 */
export function PostGrid({
  posts,
  workspace,
  select,
  action,
  onOpen,
}: {
  posts: readonly ResearchPost[];
  workspace: string;
  select?: (post: ResearchPost) => ReactNode;
  action?: (post: ResearchPost) => ReactNode;
  /** Opens a post in place instead of on its page. */
  onOpen?: (post: ResearchPost) => void;
}) {
  return (
    <ul aria-label="Posts" className={POST_GRID_CLASS}>
      {posts.map((post) => (
        <li key={post.id} data-post-id={post.id} className="flex">
          <article className="flex w-full flex-col overflow-hidden rounded-xl bg-card shadow-card">
            <div className="relative">
              <PostCover post={post} className="w-full rounded-none" />
              <OutlierBadge post={post} className="absolute top-2 left-2 shadow-card" />
              {select ? <div className="absolute top-1.5 right-1.5">{select(post)}</div> : null}
            </div>
            <div className="flex flex-1 flex-col gap-1.5 p-3">
              <PostTitleLink
                post={post}
                workspace={workspace}
                className="line-clamp-2 text-sm"
                onOpen={onOpen}
              />
              <span className="truncate text-muted-foreground text-small">
                {handleText(post.handle, post.platform)} · {RESEARCH_PLATFORM_LABELS[post.platform]}
              </span>
              <span className="flex flex-wrap gap-x-2 text-muted-foreground text-small tabular-nums">
                <span>{formatCount(post.views)} views</span>
                {post.kind ? <span>{POST_KIND_LABELS[post.kind]}</span> : null}
                {post.postedAt ? <RelativeTime value={post.postedAt} /> : null}
              </span>
              {post.metricsAt ? (
                <span className="text-muted-foreground text-small">
                  Updated <RelativeTime value={post.metricsAt} format="relative" />
                </span>
              ) : null}
              <div className="mt-auto flex min-h-7 items-center gap-2 pt-1">
                <ExtractPill post={post} />
                {action ? <div className="ml-auto">{action(post)}</div> : null}
              </div>
            </div>
          </article>
        </li>
      ))}
    </ul>
  );
}

export function PostGridSkeleton({ cards }: { cards: number }) {
  return (
    <ul aria-hidden="true" className={POST_GRID_CLASS}>
      {Array.from({ length: cards }, (_, index) => (
        <li key={index} className="flex flex-col overflow-hidden rounded-xl bg-card shadow-card">
          <Skeleton className="aspect-[4/5] w-full rounded-none" />
          <div className="flex flex-col gap-2 p-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-3 w-2/3" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="mt-1 h-7 w-24" />
          </div>
        </li>
      ))}
    </ul>
  );
}
