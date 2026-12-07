import {
  PAGE_SIZE_OPTIONS,
  RESEARCH_LENGTH_BUCKETS,
  RESEARCH_PLATFORMS,
  RESEARCH_POST_KINDS,
  RESEARCH_POST_SORTS,
  type ResearchLengthBucket,
  type ResearchPlatform,
  type ResearchPost,
  type ResearchPostKind,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Input } from "@loomcast/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FilterXIcon, LayoutGridIcon, Rows3Icon, SearchIcon, TelescopeIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { TablePagination } from "@/components/TablePagination";
import { useDebouncedValue } from "@/features/kb/use-debounced-value";
import { usePagedQuery } from "@/lib/page-search";
import { useRememberedCount } from "@/lib/remembered-count";
import {
  handleText,
  LENGTH_BUCKET_LABELS,
  POST_KIND_LABELS,
  plural,
  RESEARCH_PLATFORM_LABELS,
} from "./format";
import { PathLink, researchPagesHref } from "./links";
import { PostDialog } from "./PostDialog";
import { PostGrid, PostGridSkeleton } from "./PostGrid";
import { PostsTable, PostsTableSkeleton } from "./PostsTable";
import { filterPagesQueryOptions, postsPageQueryOptions } from "./queries";
import {
  EMPTY_POSTS_FILTER,
  EXTRACTED_FILTERS,
  EXTRACTED_LABELS,
  type ExtractedFilter,
  filterFromSearch,
  hasFilters,
  OUTLIER_FILTERS,
  type OutlierFilter,
  outlierFilterLabel,
  POSTS_PAGE_SIZE_DEFAULT,
  POSTS_SORT_LABELS,
  type PostsFilter,
  type PostsSearch,
  type PostsSort,
  type PostsView,
  postsPageQuery,
  SINCE_FILTERS,
  SINCE_LABELS,
  type SinceFilter,
  searchFromFilter,
} from "./search";
import { usePostsLive } from "./use-posts-live";

const SEARCH_DEBOUNCE_MS = 300;
const ANY = "__any";
const NOUN = ["post", "posts"] as const;

export interface PostsListProps {
  workspaceId: string;
  /** The workspace's address segment, for links. */
  workspaceParam: string;
  search: PostsSearch;
  onSearchChange: (next: PostsSearch) => void;
  /** What a table row or card offers besides opening the post, such as Extract. */
  renderAction?: (post: ResearchPost) => ReactNode;
  /** The bulk selection: a header checkbox and one per post. */
  selection?: {
    header: ReactNode;
    cell: (post: ResearchPost) => ReactNode;
  };
  /** Told which posts are on screen, for the bulk selection. */
  onPostsChange?: (posts: readonly ResearchPost[]) => void;
  /** Shown above the list, such as the bulk bar. */
  toolbar?: ReactNode;
  /** An archived workspace: the post dialog offers no Extract. */
  readOnly?: boolean;
}

/**
 * Every listed post of the workspace as a table or a grid of thumbnails, newest first. Filters,
 * the sort, the view, the page, the page size and the open post live in the address; the server
 * filters, sorts and counts, and answers one numbered page at a time.
 */
export function PostsList({
  workspaceId,
  workspaceParam,
  search,
  onSearchChange,
  renderAction,
  selection,
  onPostsChange,
  toolbar,
  readOnly = false,
}: PostsListProps) {
  usePostsLive();
  const filter = filterFromSearch(search);
  const view: PostsView = search.view ?? "table";
  const size = search.size ?? POSTS_PAGE_SIZE_DEFAULT;
  const page = search.page ?? 1;
  const navigate = useNavigate();
  const query = usePagedQuery(
    (target) => postsPageQueryOptions(workspaceId, postsPageQuery(filter, size, target)),
    page,
  );
  const posts = query.data?.items ?? [];
  const lastUpdated = latestUpdate(query.data?.lastUpdatedAt ?? null, posts);
  const placeholders = useRememberedCount(
    `research-posts.${workspaceId}`,
    query.data ? Math.min(posts.length, size) : undefined,
    8,
  );

  const reportRef = useRef(onPostsChange);
  reportRef.current = onPostsChange;
  // Rows and their extraction states, so the bulk selection follows live changes.
  const shown = posts.map((post) => `${post.id}:${post.extractStatus}`).join(",");
  useEffect(() => {
    reportRef.current?.(posts);
  }, [shown]);

  const changeFilter = (next: PostsFilter) =>
    onSearchChange(searchFromFilter(next, { view: search.view, size: search.size }));
  const changeView = (next: PostsView) =>
    onSearchChange({ ...search, view: next === "table" ? undefined : next });
  // Opening a post adds to the history, so Back closes it; closing replaces.
  const openPost = (post: ResearchPost) =>
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({ ...prev, post: post.id }),
    });
  const closePost = () =>
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({ ...prev, post: undefined }),
      replace: true,
    });

  let body: ReactNode;
  if (query.isPending) {
    const count = Math.max(1, placeholders);
    body =
      view === "grid" ? (
        <PostGridSkeleton cards={count} />
      ) : (
        <div className="overflow-hidden rounded-xl bg-card shadow-card">
          <PostsTableSkeleton rows={count} />
        </div>
      );
  } else if (query.isError && query.data === undefined) {
    body = (
      <div className="rounded-xl bg-card shadow-card">
        <ErrorState
          size="compact"
          title="Couldn't load the posts"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  } else if (posts.length === 0) {
    body = (
      <div className="rounded-xl bg-card shadow-card">
        {hasFilters(filter) ? (
          <EmptyState
            size="compact"
            icon={FilterXIcon}
            title="No post matches"
            description="Try other words or fewer filters."
            action={
              <Button
                variant="outline"
                onClick={() => changeFilter({ ...EMPTY_POSTS_FILTER, sort: filter.sort })}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            size="compact"
            icon={TelescopeIcon}
            title="No posts yet"
            description="Posts appear here once a page you track is listed. Each listing keeps the numbers and the link, never the video."
            action={
              <Button variant="outline" asChild>
                <PathLink href={researchPagesHref(workspaceParam)}>Go to Pages</PathLink>
              </Button>
            }
          />
        )}
      </div>
    );
  } else {
    body =
      view === "grid" ? (
        <>
          <PostGrid
            posts={posts}
            workspace={workspaceParam}
            select={selection?.cell}
            action={renderAction}
            onOpen={openPost}
          />
          {query.data && query.data.total > PAGE_SIZE_OPTIONS[0] ? (
            <div className="overflow-hidden rounded-xl bg-card shadow-card">
              <TablePagination
                page={query.data.page}
                pageSize={size}
                defaultSize={POSTS_PAGE_SIZE_DEFAULT}
                total={query.data.total}
                pageCount={query.data.pageCount}
                noun={NOUN}
                pending={query.isPlaceholderData}
                className={"border-t-0"}
              />
            </div>
          ) : null}
        </>
      ) : (
        <div className="overflow-hidden rounded-xl bg-card shadow-card">
          <PostsTable
            posts={posts}
            workspace={workspaceParam}
            select={selection}
            action={renderAction}
            onOpen={openPost}
          />
          {query.data ? (
            <TablePagination
              page={query.data.page}
              pageSize={size}
              defaultSize={POSTS_PAGE_SIZE_DEFAULT}
              total={query.data.total}
              pageCount={query.data.pageCount}
              noun={NOUN}
              pending={query.isPlaceholderData}
            />
          ) : null}
        </div>
      );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <PostsFilters workspaceId={workspaceId} filter={filter} onChange={changeFilter} />
        <p className="ml-auto flex min-w-20 flex-col items-end text-right text-muted-foreground text-sm tabular-nums">
          <span aria-live="polite">{query.data ? plural(query.data.total, ...NOUN) : ""}</span>
          {lastUpdated ? (
            <span data-slot="posts-updated" className="text-small">
              Last updated <RelativeTime value={lastUpdated} format="relative" />
            </span>
          ) : null}
        </p>
        <ToggleGroup
          type="single"
          value={view}
          onValueChange={(value) => {
            if (value) changeView(value as PostsView);
          }}
          aria-label="View"
        >
          <ToggleGroupItem value="table" title="Table">
            <Rows3Icon aria-hidden="true" />
            <span className="max-sm:sr-only">Table</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="grid" title="Grid">
            <LayoutGridIcon aria-hidden="true" />
            <span className="max-sm:sr-only">Grid</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {toolbar}
      <section
        aria-label="Post list"
        aria-busy={query.isPending || query.isPlaceholderData || undefined}
        className={cn("flex min-h-57 min-w-0 flex-col gap-4")}
      >
        {body}
      </section>
      <PostDialog
        videoId={search.post}
        workspaceParam={workspaceParam}
        readOnly={readOnly}
        onClose={closePost}
      />
    </div>
  );
}

/** The newest reading of the numbers: the server's, or a post's that changed live since. */
export function latestUpdate(
  server: string | null,
  posts: readonly Pick<ResearchPost, "metricsAt">[],
): string | null {
  let latest = server;
  for (const post of posts) {
    if (post.metricsAt && (latest === null || post.metricsAt > latest)) latest = post.metricsAt;
  }
  return latest;
}

function FilterSelect<T extends string>({
  label,
  value,
  anyLabel,
  options,
  onChange,
  className = "w-36",
}: {
  label: string;
  value: T | null;
  /** The choice that drops the filter; leave out for a select that always has a value. */
  anyLabel?: string;
  options: readonly { value: T; label: string }[];
  onChange: (value: T | null) => void;
  className?: string;
}) {
  return (
    <Select
      value={value ?? ANY}
      onValueChange={(next) => onChange(next === ANY ? null : (next as T))}
    >
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {anyLabel ? <SelectItem value={ANY}>{anyLabel}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PostsFilters({
  workspaceId,
  filter,
  onChange,
}: {
  workspaceId: string;
  filter: PostsFilter;
  onChange: (next: PostsFilter) => void;
}) {
  const [input, setInput] = useState(filter.q);
  const q = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);
  const latest = useRef({ filter, onChange });
  latest.current = { filter, onChange };
  const pages = useQuery(filterPagesQueryOptions(workspaceId));

  // The settled words go into the address.
  useEffect(() => {
    const { filter: current, onChange: change } = latest.current;
    if (q !== current.q) change({ ...current, q });
  }, [q]);

  // The address changed by itself (Back, Clear filters): show its words.
  const settled = useRef(q);
  settled.current = q;
  useEffect(() => {
    if (filter.q !== settled.current) setInput(filter.q);
  }, [filter.q]);

  const pageOptions = (pages.data ?? [])
    .filter((page) => filter.platform === null || page.platform === filter.platform)
    .map((page) => ({
      value: page.id,
      label: `${handleText(page.handle, page.platform)} · ${RESEARCH_PLATFORM_LABELS[page.platform]}`,
    }));
  // A page named by the address but not (yet) listed still shows as chosen.
  if (filter.pageId && !pageOptions.some((option) => option.value === filter.pageId)) {
    pageOptions.unshift({ value: filter.pageId, label: "This page" });
  }

  return (
    <search aria-label="Filter posts" className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-60">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Search captions, hooks and transcripts"
          placeholder="Search posts"
          value={input}
          maxLength={200}
          className="pl-8"
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && input) {
              event.preventDefault();
              setInput("");
              onChange({ ...filter, q: "" });
            }
          }}
        />
      </div>
      <FilterSelect<ResearchPlatform>
        label="Platform"
        value={filter.platform}
        anyLabel="Every platform"
        options={RESEARCH_PLATFORMS.map((value) => ({
          value,
          label: RESEARCH_PLATFORM_LABELS[value],
        }))}
        // A page of another platform no longer fits: the page filter goes with it.
        onChange={(platform) =>
          onChange({
            ...filter,
            platform,
            pageId:
              platform !== null &&
              filter.pageId !== null &&
              pages.data?.find((page) => page.id === filter.pageId)?.platform !== platform
                ? null
                : filter.pageId,
          })
        }
      />
      <FilterSelect<string>
        label="Page"
        value={filter.pageId}
        anyLabel="Every page"
        options={pageOptions}
        onChange={(pageId) => onChange({ ...filter, pageId })}
        className="w-44"
      />
      <FilterSelect<ResearchPostKind>
        label="Format"
        value={filter.kind}
        anyLabel="Every format"
        options={RESEARCH_POST_KINDS.map((value) => ({ value, label: POST_KIND_LABELS[value] }))}
        onChange={(kind) => onChange({ ...filter, kind })}
      />
      <FilterSelect<ResearchLengthBucket>
        label="Length"
        value={filter.length}
        anyLabel="Any length"
        options={RESEARCH_LENGTH_BUCKETS.map((value) => ({
          value,
          label: LENGTH_BUCKET_LABELS[value],
        }))}
        onChange={(length) => onChange({ ...filter, length })}
      />
      <FilterSelect<`${OutlierFilter}`>
        label="Outlier"
        value={filter.outlier === null ? null : (String(filter.outlier) as `${OutlierFilter}`)}
        anyLabel="Any outlier"
        options={OUTLIER_FILTERS.map((value) => ({
          value: String(value) as `${OutlierFilter}`,
          label: outlierFilterLabel(value),
        }))}
        onChange={(value) =>
          onChange({ ...filter, outlier: value === null ? null : (Number(value) as OutlierFilter) })
        }
        className="w-48"
      />
      <FilterSelect<SinceFilter>
        label="Posted"
        value={filter.since}
        anyLabel="Any time"
        options={SINCE_FILTERS.map((value) => ({ value, label: SINCE_LABELS[value] }))}
        onChange={(since) => onChange({ ...filter, since })}
      />
      <FilterSelect<ExtractedFilter>
        label="Extraction"
        value={filter.extracted}
        anyLabel="Extracted or not"
        options={EXTRACTED_FILTERS.map((value) => ({ value, label: EXTRACTED_LABELS[value] }))}
        onChange={(extracted) => onChange({ ...filter, extracted })}
        className="w-40"
      />
      <FilterSelect<PostsSort>
        label="Sort"
        value={filter.sort}
        options={RESEARCH_POST_SORTS.map((value) => ({ value, label: POSTS_SORT_LABELS[value] }))}
        onChange={(sort) => onChange({ ...filter, sort: sort ?? "recent" })}
        className="w-32"
      />
    </search>
  );
}
