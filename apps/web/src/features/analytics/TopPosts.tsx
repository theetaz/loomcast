import type { PostPerformance } from "@loomcast/contracts";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { cn } from "@loomcast/ui/lib/cn";
import { ExternalLinkIcon } from "lucide-react";
import { ItemLink } from "@/features/content-item/ItemLink";
import { useWorkspaceParam } from "@/features/workspace/current";
import { ShareBar } from "./ByChannel";
import { BUSY_FADE } from "./chart-kit";
import { engagementRate, formatDay, formatFullCount, formatRate } from "./format";
import { PLATFORM_FILL, PLATFORM_LABELS } from "./platforms";
import { topPostShares } from "./shape";

/** A permalink a reader can open: platform links only, never `dryrun://`. */
export function openablePermalink(permalink: string | null): string | null {
  return permalink?.startsWith("https://") ? permalink : null;
}

export function PlatformLabel({ platform }: { platform: PostPerformance["platform"] }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        aria-hidden="true"
        className={cn("size-2 shrink-0 rounded-xs", PLATFORM_FILL[platform])}
      />
      {PLATFORM_LABELS[platform]}
    </span>
  );
}

/** The most-viewed posts of the range, most first, each with a bar against the top post. */
export function TopPosts({
  posts,
  busy,
  note,
}: {
  posts: readonly PostPerformance[];
  busy: boolean;
  note: string;
}) {
  return (
    <SectionCard
      title="Top posts"
      note={note}
      aria-busy={busy || undefined}
      className={BUSY_FADE}
      flush
    >
      <TopPostsTable posts={posts} />
    </SectionCard>
  );
}

export function TopPostsTable({ posts }: { posts: readonly PostPerformance[] }) {
  const workspaceParam = useWorkspaceParam();
  const shares = topPostShares(posts);
  return (
    <Table className="min-w-160">
      <caption className="sr-only">Top posts by views</caption>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-10 text-right">#</TableHead>
          <TableHead>Video</TableHead>
          <TableHead>Channel</TableHead>
          <TableHead>Published</TableHead>
          <TableHead className="text-right">Views</TableHead>
          <TableHead className="w-32">
            <span className="sr-only">Share of the top post</span>
          </TableHead>
          <TableHead className="text-right">Engagement</TableHead>
          <TableHead className="w-10">
            <span className="sr-only">Post</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {posts.map((post, index) => {
          const permalink = openablePermalink(post.permalink);
          const views = post.metrics?.views ?? null;
          const share = shares[index] ?? null;
          return (
            <TableRow key={post.postId}>
              <TableCell className="text-right text-muted-foreground tnum">{index + 1}</TableCell>
              <th scope="row" className="h-(--row-h) max-w-72 px-3 text-left font-normal">
                <ItemLink
                  itemId={post.itemId}
                  from={{ key: "analytics" }}
                  workspace={workspaceParam}
                  className="block truncate rounded-sm font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {post.title}
                </ItemLink>
              </th>
              <TableCell className="text-text-2">
                <PlatformLabel platform={post.platform} />
              </TableCell>
              <TableCell className="text-text-2 tnum">
                {formatDay(Date.parse(post.publishedAt), true)}
              </TableCell>
              <TableCell className="text-right font-medium text-foreground tnum">
                {views === null ? (
                  <span className="font-normal text-muted-foreground">Not measured yet</span>
                ) : (
                  formatFullCount(views)
                )}
              </TableCell>
              <TableCell aria-hidden="true">
                {share !== null ? (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <ShareBar share={share} className="bg-chart-1" />
                  </div>
                ) : null}
              </TableCell>
              <TableCell className="text-right text-text-2 tnum">
                {formatRate(engagementRate(post.metrics))}
              </TableCell>
              <TableCell className="text-right">
                {permalink ? (
                  <a
                    href={permalink}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open “${post.title}” on ${PLATFORM_LABELS[post.platform]}`}
                    className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
                  </a>
                ) : null}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
