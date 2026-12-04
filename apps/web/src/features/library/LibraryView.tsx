import type { ContentItem } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  FilterXIcon,
  KanbanIcon,
  LayoutGridIcon,
  LibraryBigIcon,
  PlusIcon,
  Rows3Icon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { StaleListPill } from "@/components/StaleListPill";
import { TablePagination } from "@/components/TablePagination";
import { pageOf, usePagedQuery } from "@/lib/page-search";
import { clearListStale } from "@/lib/stale-lists";
import { useFocusItem } from "@/lib/use-focus-item";
import { nextSort, sortItems } from "./items";
import { LibraryFilters } from "./LibraryFilters";
import { LibraryGrid, LibraryGridSkeleton } from "./LibraryGrid";
import { LibrarySortMenu } from "./LibrarySortMenu";
import { LibraryTable, LibraryTableSkeleton } from "./LibraryTable";
import { NewIdeaDialog } from "./NewIdeaDialog";
import { PipelineBoard } from "./PipelineBoard";
import { QuickActions } from "./QuickActions";
import {
  contentCountsQueryOptions,
  contentListQueryOptions,
  contentPageQueryOptions,
  libraryListKey,
  useSeriesOptions,
} from "./queries";
import {
  DEFAULT_LIBRARY_SORT,
  filterFromSearch,
  hasFilters,
  LIBRARY_PAGE_SIZE_DEFAULT,
  type LibraryFilter,
  type LibrarySearch,
  type LibrarySort,
  searchFromFilter,
} from "./search";
import { TypeChips, typeCounts } from "./TypeChips";
import { useContentLive } from "./use-content-live";
import { type LibraryView as LibraryViewMode, useLibraryView } from "./view-preference";

const NOUN = ["video", "videos"] as const;
const countFormat = new Intl.NumberFormat();

export interface LibraryViewProps {
  /** The workspace whose library this is. */
  workspaceId: string;
  search: LibrarySearch;
  onSearchChange: (next: LibrarySearch) => void;
}

/**
 * A workspace's content items with their filters, as a table read in numbered pages or a read-only
 * pipeline board (remembered per browser). Filters, sort, page and page size live in the address,
 * and the server sorts and pages. Live events update the rows on screen in place and offer a
 * refresh for anything else, so rows never move under the reader.
 */
export function LibraryView({ workspaceId, search, onSearchChange }: LibraryViewProps) {
  useContentLive();
  const filter = useMemo(() => filterFromSearch(search, workspaceId), [search, workspaceId]);
  const sort = search.sort ?? DEFAULT_LIBRARY_SORT;
  const { page, pageSize } = pageOf(search, LIBRARY_PAGE_SIZE_DEFAULT);
  const series = useSeriesOptions(workspaceId);
  const seriesName = useCallback((id: string) => series.byId.get(id)?.name, [series.byId]);
  const [view, setView] = useLibraryView();
  // The table and the grid read the same numbered pages; the board reads a cursor list.
  const paged = view !== "board";
  const listKey = libraryListKey(filter);

  const table = usePagedQuery(
    (target) => ({
      ...contentPageQueryOptions(filter, sort, target, pageSize),
      enabled: paged,
    }),
    page,
  );
  const board = useInfiniteQuery({
    ...contentListQueryOptions(filter),
    enabled: view === "board",
  });
  const counts = useQuery({ ...contentCountsQueryOptions(filter), enabled: view === "board" });
  // The type chips count with every filter but the types themselves.
  const allTypes = useMemo(() => ({ ...filter, formats: [] }), [filter]);
  const chipCounts = useQuery(contentCountsQueryOptions(allTypes));
  const boardItems = useMemo(() => {
    const loaded = board.data?.pages.flatMap((entry) => entry.items) ?? [];
    return sortItems(loaded, sort, seriesName);
  }, [board.data, sort, seriesName]);

  // A page read afresh is current again.
  const tableUpdatedAt = table.isPlaceholderData ? 0 : table.dataUpdatedAt;
  useEffect(() => {
    if (tableUpdatedAt > 0) clearListStale(listKey);
  }, [tableUpdatedAt, listKey]);

  // A new page starts at the top of the table when the reader had scrolled past it.
  const sectionRef = useRef<HTMLElement>(null);
  const shownPage = table.isPlaceholderData ? undefined : table.data?.page;
  const lastPage = useRef(shownPage);
  useEffect(() => {
    if (shownPage === undefined || shownPage === lastPage.current) return;
    const first = lastPage.current === undefined;
    lastPage.current = shownPage;
    const section = sectionRef.current;
    if (!first && section && section.getBoundingClientRect().top < 0) {
      section.scrollIntoView({ block: "start" });
    }
  }, [shownPage]);

  const changeFilter = (next: LibraryFilter) =>
    onSearchChange(searchFromFilter(next, sort, search.size));
  const actions = (item: ContentItem) => <QuickActions item={item} />;

  const total = paged ? table.data?.total : counts.data?.total;
  const status: BodyStatus = paged
    ? table.isPending
      ? "pending"
      : table.isError && table.data === undefined
        ? "error"
        : table.data?.total === 0
          ? "empty"
          : "ready"
    : board.isPending
      ? "pending"
      : board.isError
        ? "error"
        : boardItems.length === 0
          ? "empty"
          : "ready";
  const activeError = paged ? table.error : board.error;
  const retry = () => void (paged ? table.refetch() : board.refetch());
  const pagePending = paged && table.isPlaceholderData;
  // A video to point out, such as one just sent back to the script.
  useFocusItem(sectionRef, search.focus, status === "ready" && !pagePending);
  const changeSort = (next: LibrarySort) =>
    onSearchChange(searchFromFilter(filter, next, search.size));

  return (
    <div className="flex flex-col gap-4">
      <TypeChips
        value={filter.formats ?? []}
        onChange={(formats) => changeFilter({ ...filter, formats })}
        counts={typeCounts(chipCounts.data)}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <LibraryFilters filter={filter} onChange={changeFilter} series={series.options} />
        <div className="ml-auto flex items-center gap-3">
          {paged ? (
            <StaleListPill
              listKey={listKey}
              onRefresh={() => void table.refetch()}
              refreshing={table.isRefetching}
            />
          ) : null}
          <p aria-live="polite" className="text-muted-foreground text-sm tabular-nums">
            {total === undefined
              ? ""
              : `${countFormat.format(total)} ${total === 1 ? NOUN[0] : NOUN[1]}`}
          </p>
          {/* The table sorts by its headers; the other views need a control. */}
          {view !== "table" ? <LibrarySortMenu sort={sort} onSortChange={changeSort} /> : null}
        </div>
        <ToggleGroup
          type="single"
          value={view}
          onValueChange={(value) => {
            if (value) setView(value as LibraryViewMode);
          }}
          aria-label="View"
        >
          <ToggleGroupItem value="table" title="Table">
            <Rows3Icon aria-hidden="true" />
            <span className="max-sm:sr-only">Table</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="board" title="Board">
            <KanbanIcon aria-hidden="true" />
            <span className="max-sm:sr-only">Board</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="grid" title="Grid">
            <LayoutGridIcon aria-hidden="true" />
            <span className="max-sm:sr-only">Grid</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <section
        ref={sectionRef}
        aria-label="Videos"
        aria-busy={status === "pending" || pagePending || undefined}
        className={cn(
          "min-h-57 min-w-0 scroll-mt-4",
          // Board columns and grid cards stand on the page; the table, errors and empty states
          // sit in a card.
          (view === "table" ||
            status === "error" ||
            status === "empty" ||
            (status === "pending" && view === "board")) &&
            "overflow-hidden rounded-xl bg-card shadow-card",
        )}
      >
        <ListBody
          skeleton={
            view === "grid" ? (
              <LibraryGridSkeleton cards={pageSize} />
            ) : (
              <LibraryTableSkeleton rows={pageSize} />
            )
          }
          status={status}
          error={activeError}
          onRetry={retry}
          filter={filter}
          onClearFilters={() =>
            changeFilter({
              ...filter,
              states: [],
              formats: [],
              seriesId: null,
              from: null,
              to: null,
              q: "",
            })
          }
          emptyAction={
            <NewIdeaDialog workspaceId={workspaceId}>
              <Button variant="outline">
                <PlusIcon aria-hidden="true" />
                New idea
              </Button>
            </NewIdeaDialog>
          }
        >
          {view === "board" ? (
            <>
              <PipelineBoard
                items={boardItems}
                states={filter.states}
                seriesName={seriesName}
                actions={actions}
                counts={counts.data?.byState}
              />
              {board.hasNextPage ? (
                <div className="flex justify-center pt-1">
                  <Button
                    variant="ghost"
                    onClick={() => void board.fetchNextPage()}
                    disabled={board.isFetchingNextPage}
                  >
                    <ButtonLabel labels={["Load more", "Loading…"]}>
                      {board.isFetchingNextPage ? "Loading…" : "Load more"}
                    </ButtonLabel>
                  </Button>
                </div>
              ) : null}
            </>
          ) : table.data ? (
            <>
              <div
                className={cn(
                  "transition-opacity duration-150 motion-reduce:transition-none",
                  pagePending && "pointer-events-none opacity-60",
                )}
              >
                {table.isError ? (
                  <ErrorState
                    size="compact"
                    title={`Couldn't load page ${page}`}
                    error={table.error}
                    onRetry={retry}
                    retrying={table.isFetching}
                  />
                ) : view === "grid" ? (
                  <LibraryGrid
                    items={table.data.items}
                    sort={sort}
                    seriesName={seriesName}
                    actions={actions}
                  />
                ) : (
                  <LibraryTable
                    items={table.data.items}
                    sort={sort}
                    seriesName={seriesName}
                    onSortChange={(key) => changeSort(nextSort(sort, key))}
                    actions={actions}
                  />
                )}
              </div>
              <TablePagination
                page={page}
                pageSize={pageSize}
                defaultSize={LIBRARY_PAGE_SIZE_DEFAULT}
                total={table.data.total}
                pageCount={Math.max(1, Math.ceil(table.data.total / pageSize))}
                noun={NOUN}
                pending={pagePending}
                // Under the grid the footer is its own bar.
                {...(view === "grid"
                  ? { className: "mt-4 rounded-xl border-t-0 bg-card shadow-card" }
                  : {})}
              />
            </>
          ) : null}
        </ListBody>
      </section>
    </div>
  );
}

type BodyStatus = "pending" | "error" | "empty" | "ready";

function ListBody({
  skeleton,
  status,
  error,
  onRetry,
  filter,
  onClearFilters,
  emptyAction,
  children,
}: {
  /** What stands in while the first page loads. */
  skeleton: ReactNode;
  status: BodyStatus;
  error: unknown;
  onRetry: () => void;
  filter: LibraryFilter;
  onClearFilters: () => void;
  emptyAction: ReactNode;
  children: ReactNode;
}) {
  if (status === "pending") return <>{skeleton}</>;
  if (status === "error") {
    return (
      <ErrorState size="compact" title="Couldn't load the videos" error={error} onRetry={onRetry} />
    );
  }
  if (status === "empty") {
    return hasFilters(filter) ? (
      <EmptyState
        size="compact"
        icon={FilterXIcon}
        title="No videos match these filters"
        description="Try another state or series, a wider date range, or fewer words."
        action={
          <Button variant="outline" onClick={onClearFilters}>
            Clear filters
          </Button>
        }
      />
    ) : (
      <EmptyState
        size="compact"
        icon={LibraryBigIcon}
        title="No videos yet"
        description="Every video starts as an idea. Add one, then produce it through review."
        action={emptyAction}
      />
    );
  }
  return <>{children}</>;
}
