import { RESEARCH_SCAN_LIMITS, type ResearchPost } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Checkbox } from "@loomcast/ui/components/checkbox";
import { SectionCard } from "@loomcast/ui/components/section-card";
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
import { useInfiniteQuery } from "@tanstack/react-query";
import { ImageOffIcon, ScanSearchIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api";
import { formatCount, formatFullCount, formatOutlier, NO_VALUE } from "../format";
import { researchPostPath, researchPostsPath } from "../links";
import { researchPagePostsQueryOptions, useExtractPosts } from "../queries";
import { HrefLink } from "../shell/HrefLink";
import {
  canExtract,
  type ExtractState,
  extractOutcomeText,
  extractState,
  formatLength,
  formatPostDay,
  POST_KIND_LABELS,
} from "./post-words";

const COLUMNS = [
  { key: "date", label: "Date" },
  { key: "cover", label: "Cover" },
  { key: "caption", label: "Caption" },
  { key: "kind", label: "Kind" },
  { key: "length", label: "Length", numeric: true },
  { key: "views", label: "Views", numeric: true },
  { key: "likes", label: "Likes", numeric: true },
  { key: "comments", label: "Comments", numeric: true },
  { key: "outlier", label: "Outlier", numeric: true },
  { key: "status", label: "Extraction" },
] as const;

const STATE_TONE: Record<ExtractState, string> = {
  breakdown: "before:bg-status-green",
  listed: "before:bg-status-gray",
  queued: "before:bg-status-gray",
  extracting: "before:bg-status-violet",
  login: "before:bg-status-amber",
  failed: "before:bg-status-red",
  not_video: "before:bg-status-gray",
  removed: "before:bg-status-gray",
};

/**
 * The page's posts (spec 5d): date, cover, caption start, kind, length, numbers, outlier and
 * where extraction stands, with Extract per row and for the selected rows (up to 20 at once).
 * Newest first, 20 rows at a time.
 */
export function PagePosts({
  workspaceId,
  workspaceSlug,
  pageId,
}: {
  workspaceId: string;
  workspaceSlug: string;
  pageId: string;
}) {
  const posts = useInfiniteQuery(researchPagePostsQueryOptions(workspaceId, pageId));
  const extract = useExtractPosts(workspaceId);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const items = posts.data?.pages.flatMap((page) => page.items) ?? [];
  const chosen = items.filter((post) => selected.has(post.id));
  const extractable = items.filter(canExtract);
  const tooMany = chosen.length > RESEARCH_SCAN_LIMITS.extractPerRequest;

  const run = (ids: string[]) => {
    setPendingIds(new Set(ids));
    extract.mutate(
      { videoIds: ids },
      {
        onSuccess: ({ results }) => {
          toast.success(ids.length === 1 ? "Extraction asked for" : "Extractions asked for", {
            description: extractOutcomeText(results),
          });
          setSelected(new Set());
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't start the extraction.")),
        onSettled: () => setPendingIds(new Set()),
      },
    );
  };

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <SectionCard
      title="Posts"
      flush
      action={
        <HrefLink
          href={researchPostsPath(workspaceSlug, { pageId })}
          className="text-sm text-text-2 underline-offset-2 hover:underline"
        >
          All of its posts
        </HrefLink>
      }
      contentClassName="flex flex-col"
    >
      <div className="flex min-h-12 flex-wrap items-center gap-2 border-divider border-b px-(--card-pad) pb-3">
        <span
          className={cn(
            "mr-auto text-sm tabular-nums",
            tooMany ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {chosen.length === 0
            ? "Select posts to extract them together."
            : tooMany
              ? `${chosen.length} selected; extract at most ${RESEARCH_SCAN_LIMITS.extractPerRequest} at once.`
              : `${chosen.length} selected`}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={chosen.length === 0 || tooMany || extract.isPending}
          onClick={() => run(chosen.map((post) => post.id))}
        >
          <ScanSearchIcon aria-hidden="true" />
          <ButtonLabel labels={["Extract selected", "Asking…"]}>
            {extract.isPending && pendingIds.size > 1 ? "Asking…" : "Extract selected"}
          </ButtonLabel>
        </Button>
      </div>
      {posts.data === undefined ? (
        posts.isError ? (
          <p className="px-(--card-pad) py-6 text-muted-foreground text-sm">
            {errorMessage(posts.error, "Couldn't load the posts.")}
          </p>
        ) : (
          <PostsSkeleton />
        )
      ) : items.length === 0 ? (
        <p className="px-(--card-pad) py-6 text-muted-foreground text-sm">
          No posts listed yet. They show here after the first listing.
        </p>
      ) : (
        <>
          <Table aria-label="Posts of this page">
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    aria-label="Select every post that can be extracted"
                    checked={
                      extractable.length > 0 && extractable.every((post) => selected.has(post.id))
                        ? true
                        : chosen.length > 0
                          ? "indeterminate"
                          : false
                    }
                    disabled={extractable.length === 0}
                    onCheckedChange={(on) =>
                      setSelected(
                        on === true ? new Set(extractable.map((post) => post.id)) : new Set(),
                      )
                    }
                  />
                </TableHead>
                {COLUMNS.map((column) => (
                  <TableHead
                    key={column.key}
                    className={"numeric" in column ? "text-right" : undefined}
                  >
                    {column.label}
                  </TableHead>
                ))}
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((post) => (
                <PostRow
                  key={post.id}
                  post={post}
                  workspaceSlug={workspaceSlug}
                  selected={selected.has(post.id)}
                  onSelect={(on) => toggle(post.id, on)}
                  pending={extract.isPending && pendingIds.has(post.id)}
                  disabled={extract.isPending}
                  onExtract={() => run([post.id])}
                />
              ))}
            </TableBody>
          </Table>
          {posts.hasNextPage ? (
            <div className="flex justify-center px-(--card-pad) pt-3">
              <Button
                variant="outline"
                size="sm"
                disabled={posts.isFetchingNextPage}
                onClick={() => void posts.fetchNextPage()}
              >
                <ButtonLabel labels={["Show more", "Loading…"]}>
                  {posts.isFetchingNextPage ? "Loading…" : "Show more"}
                </ButtonLabel>
              </Button>
            </div>
          ) : null}
        </>
      )}
    </SectionCard>
  );
}

function PostRow({
  post,
  workspaceSlug,
  selected,
  onSelect,
  pending,
  disabled,
  onExtract,
}: {
  post: ResearchPost;
  workspaceSlug: string;
  selected: boolean;
  onSelect: (on: boolean) => void;
  pending: boolean;
  disabled: boolean;
  onExtract: () => void;
}) {
  const state = extractState(post);
  const can = canExtract(post);
  const caption = (post.caption ?? "").trim();
  const name = caption ? caption.slice(0, 60) : `post ${post.externalId}`;
  return (
    <TableRow data-post-id={post.id} data-state={selected ? "selected" : undefined}>
      <TableCell>
        <Checkbox
          aria-label={`Select ${name}`}
          checked={selected}
          disabled={!can}
          onCheckedChange={(on) => onSelect(on === true)}
        />
      </TableCell>
      <TableCell className="whitespace-nowrap tabular-nums">
        {formatPostDay(post) ?? NO_VALUE}
      </TableCell>
      <TableCell>
        <span className="relative block aspect-[4/5] w-8 overflow-hidden rounded-sm bg-muted">
          {post.coverUrl ? (
            <img src={post.coverUrl} alt="" loading="lazy" className="size-full object-cover" />
          ) : (
            <ImageOffIcon
              aria-hidden="true"
              className="absolute inset-0 m-auto size-3 text-muted-foreground"
            />
          )}
        </span>
      </TableCell>
      <TableCell className="max-w-64 min-w-40">
        <HrefLink
          href={researchPostPath(workspaceSlug, post.id)}
          className="line-clamp-1 text-foreground hover:underline"
        >
          {caption || "No caption"}
        </HrefLink>
      </TableCell>
      <TableCell>{post.kind ? POST_KIND_LABELS[post.kind] : NO_VALUE}</TableCell>
      <TableCell className="text-right tabular-nums">
        {formatLength(post.durationS) ?? NO_VALUE}
      </TableCell>
      <TableCell className="text-right tabular-nums" title={formatFullCount(post.views)}>
        {formatCount(post.views)}
      </TableCell>
      <TableCell className="text-right tabular-nums">{formatCount(post.likes)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatCount(post.comments)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatOutlier(post.outlierScore)}</TableCell>
      <TableCell>
        <span
          data-extract={state.state}
          title={post.extractError?.message ?? undefined}
          className={cn(
            "inline-flex items-center gap-1.5 whitespace-nowrap text-text-2 text-xs",
            "before:size-1.5 before:shrink-0 before:rounded-full before:content-['']",
            STATE_TONE[state.state],
          )}
        >
          {state.label}
        </span>
      </TableCell>
      <TableCell>
        {can ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={onExtract}
            aria-label={`Extract ${name}`}
          >
            <ButtonLabel labels={["Extract", "Asking…"]}>
              {pending ? "Asking…" : "Extract"}
            </ButtonLabel>
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function PostsSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2 px-(--card-pad) py-3">
      {Array.from({ length: 6 }, (_, index) => (
        <Skeleton key={index} className="h-11 w-full" />
      ))}
    </div>
  );
}
