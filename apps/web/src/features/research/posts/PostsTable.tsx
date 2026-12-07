import type { ResearchPost } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { cn } from "@loomcast/ui/lib/cn";
import type { ReactNode } from "react";
import { RelativeTime } from "@/components/RelativeTime";
import {
  formatCount,
  formatLength,
  handleText,
  NO_VALUE,
  POST_KIND_LABELS,
  postTitle,
  RESEARCH_PLATFORM_LABELS,
} from "./format";
import { PathLink, researchPostHref } from "./links";
import { ExtractPill, OutlierBadge, PostCover } from "./PostBits";

const NUMERIC = ["Length", "Views", "Likes", "Comments", "Outlier"] as const;
const COLUMNS = ["Post", "Kind", ...NUMERIC, "Posted", "Updated", "Extraction"] as const;

const titleLink =
  "rounded-sm font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The post's title as a link to its page. With `onOpen`, a plain click opens the post in place
 * (the Posts tab's dialog); a new tab or window still gets the full page.
 */
export function PostTitleLink({
  post,
  workspace,
  className,
  onOpen,
}: {
  post: ResearchPost;
  workspace: string;
  className?: string;
  onOpen?: (post: ResearchPost) => void;
}) {
  return (
    <PathLink
      href={researchPostHref(workspace, post.id)}
      className={cn(titleLink, className)}
      onClick={
        onOpen
          ? (event) => {
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              ) {
                return;
              }
              event.preventDefault();
              onOpen(post);
            }
          : undefined
      }
    >
      {postTitle(post)}
    </PathLink>
  );
}

/**
 * Posts as table rows: one line each, numbers right-aligned. `select` adds a first column (the
 * bulk extraction's checkboxes) and `action` a last one (a row's Extract).
 */
export function PostsTable({
  posts,
  workspace,
  select,
  action,
  onOpen,
}: {
  posts: readonly ResearchPost[];
  /** The workspace's address segment, for links. */
  workspace: string;
  select?: { header: ReactNode; cell: (post: ResearchPost) => ReactNode };
  action?: (post: ResearchPost) => ReactNode;
  /** Opens a post in place instead of on its page. */
  onOpen?: (post: ResearchPost) => void;
}) {
  return (
    <Table aria-label="Posts">
      <PostsTableHeader select={select?.header} action={action !== undefined} />
      <TableBody>
        {posts.map((post) => (
          <TableRow key={post.id} data-post-id={post.id}>
            {select ? <TableCell className="w-10">{select.cell(post)}</TableCell> : null}
            <TableCell className="max-w-96 min-w-64">
              <div className="flex min-w-0 items-center gap-3">
                <PostCover post={post} className="w-9" />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <PostTitleLink
                    post={post}
                    workspace={workspace}
                    className="truncate"
                    onOpen={onOpen}
                  />
                  <span className="truncate text-muted-foreground text-small">
                    {handleText(post.handle, post.platform)} ·{" "}
                    {RESEARCH_PLATFORM_LABELS[post.platform]}
                  </span>
                </div>
              </div>
            </TableCell>
            <TableCell>{post.kind ? POST_KIND_LABELS[post.kind] : NO_VALUE}</TableCell>
            <TableCell className="text-right tabular-nums">
              {formatLength(post.durationS)}
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(post.views)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(post.likes)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(post.comments)}</TableCell>
            <TableCell className="text-right">
              <OutlierBadge post={post} />
            </TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground">
              {post.postedAt ? (
                <>
                  {post.postedAtApprox ? (
                    <>
                      <span className="sr-only">about </span>
                      <span aria-hidden="true">~</span>
                    </>
                  ) : null}
                  <RelativeTime value={post.postedAt} />
                </>
              ) : (
                NO_VALUE
              )}
            </TableCell>
            <TableCell
              className="whitespace-nowrap text-muted-foreground"
              title={post.metricsAt ? "When its numbers were last read" : undefined}
            >
              {post.metricsAt ? <RelativeTime value={post.metricsAt} /> : NO_VALUE}
            </TableCell>
            <TableCell>
              <ExtractPill post={post} />
            </TableCell>
            {action ? <TableCell className="w-28 text-right">{action(post)}</TableCell> : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function PostsTableHeader({ select, action }: { select?: ReactNode; action?: boolean }) {
  return (
    <TableHeader>
      <TableRow>
        {select !== undefined ? <TableHead className="w-10">{select}</TableHead> : null}
        {COLUMNS.map((column) => (
          <TableHead
            key={column}
            className={(NUMERIC as readonly string[]).includes(column) ? "text-right" : undefined}
          >
            {column}
          </TableHead>
        ))}
        {action ? (
          <TableHead className="w-28">
            <span className="sr-only">Actions</span>
          </TableHead>
        ) : null}
      </TableRow>
    </TableHeader>
  );
}

/** The table while the first page loads: the real header and rows of the real height. */
export function PostsTableSkeleton({ rows }: { rows: number }) {
  return (
    <Table aria-hidden="true">
      <PostsTableHeader />
      <TableBody>
        {Array.from({ length: rows }, (_, index) => (
          <TableRow key={index}>
            <TableCell>
              <div className="flex items-center gap-3">
                <Skeleton className="aspect-[4/5] w-9 rounded-md" />
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-3 w-28" />
                </div>
              </div>
            </TableCell>
            {COLUMNS.slice(1).map((column) => (
              <TableCell key={column}>
                <Skeleton className="ml-auto h-4 w-12" />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
