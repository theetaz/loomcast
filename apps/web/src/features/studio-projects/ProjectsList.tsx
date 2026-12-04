import {
  PROGRESS_STEP_LABELS,
  PROGRESS_STEPS,
  STUDIO_LIMITS,
  STUDIO_PROJECT_STATUS_FILTERS,
  type StudioProject,
  type StudioProjectStatusFilter,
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
import { ClapperboardIcon, FilterXIcon, LayoutGridIcon, Rows3Icon, SearchIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { TablePagination } from "@/components/TablePagination";
import { useDebouncedValue } from "@/features/kb/use-debounced-value";
import { pageOf, usePagedQuery } from "@/lib/page-search";
import { useRememberedCount } from "@/lib/remembered-count";
import { plural } from "./format";
import { PROJECT_GRID_CLASS, ProjectCard, ProjectCardSkeleton } from "./ProjectCard";
import { ProjectsTable, ProjectsTableSkeleton } from "./ProjectsTable";
import { projectsPageQueryOptions } from "./queries";
import {
  filterFromSearch,
  hasFilters,
  PROJECTS_PAGE_SIZE_DEFAULT,
  type ProjectsFilter,
  type ProjectsSearch,
  type ProjectsView,
  pageQuery,
  STATUS_FILTER_LABELS,
  searchFromFilter,
} from "./search";
import { useStudioLive } from "./use-studio-live";

const SEARCH_DEBOUNCE_MS = 300;
const ALL_STAGES = "__all";
const NOUN = ["project", "projects"] as const;

export interface ProjectsListProps {
  workspaceId: string;
  search: ProjectsSearch;
  onSearchChange: (next: ProjectsSearch) => void;
  /** The empty list's next step: New project, or nothing in an archived workspace. */
  emptyAction?: ReactNode;
  /** A project's title as shown, such as a link to it. */
  renderTitle?: (project: StudioProject) => ReactNode;
}

/**
 * A workspace's projects as same-height cards or a table, read in numbered pages. Search, status,
 * stage, view, page and page size live in the address; the server filters and pages. Live events
 * update the projects on screen, such as a running tool's progress on its card.
 */
export function ProjectsList({
  workspaceId,
  search,
  onSearchChange,
  emptyAction,
  renderTitle,
}: ProjectsListProps) {
  useStudioLive();
  const filter = filterFromSearch(search);
  const view: ProjectsView = search.view ?? "cards";
  const { page, pageSize } = pageOf(search, PROJECTS_PAGE_SIZE_DEFAULT);
  const query = usePagedQuery(
    (target) => projectsPageQueryOptions(workspaceId, pageQuery(filter, target, pageSize)),
    page,
  );
  const settled = query.isPlaceholderData ? undefined : query.data?.items.length;
  const placeholders = useRememberedCount(`studio-projects.${workspaceId}`, settled, 6);

  const changeFilter = (next: ProjectsFilter) =>
    onSearchChange(searchFromFilter(next, { view: search.view, size: search.size }));
  const changeView = (next: ProjectsView) =>
    onSearchChange({ ...search, view: next === "cards" ? undefined : next });

  const total = query.data?.total;
  const pending = query.isPlaceholderData;

  let body: ReactNode;
  if (query.isPending) {
    body =
      view === "cards" ? (
        <ul aria-hidden="true" className={PROJECT_GRID_CLASS}>
          {Array.from({ length: Math.max(1, placeholders) }, (_, index) => (
            <li key={index}>
              <ProjectCardSkeleton />
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-hidden rounded-xl bg-card shadow-card">
          <ProjectsTableSkeleton rows={Math.max(1, placeholders)} />
        </div>
      );
  } else if (query.isError && query.data === undefined) {
    body = (
      <div className="rounded-xl bg-card shadow-card">
        <ErrorState
          size="compact"
          title="Couldn't load the projects"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  } else if (query.data && query.data.total === 0) {
    body = (
      <div className="rounded-xl bg-card shadow-card">
        {hasFilters(filter) ? (
          <EmptyState
            size="compact"
            icon={FilterXIcon}
            title="No project matches"
            description="Try other words, another status or every stage."
            action={
              <Button
                variant="outline"
                onClick={() => changeFilter({ q: "", status: "active", stage: null })}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            size="compact"
            icon={ClapperboardIcon}
            title="No projects yet"
            description="A project holds one production: its sources, what the tools found, your notes and the pipeline."
            action={emptyAction}
          />
        )}
      </div>
    );
  } else if (query.data) {
    const items = query.data.items;
    body = (
      <>
        <div
          className={cn(
            "transition-opacity duration-150 motion-reduce:transition-none",
            pending && "pointer-events-none opacity-60",
          )}
        >
          {view === "cards" ? (
            <ul aria-label="Projects" className={PROJECT_GRID_CLASS}>
              {items.map((project) => (
                <li key={project.id}>
                  <ProjectCard project={project} title={renderTitle?.(project)} />
                </li>
              ))}
            </ul>
          ) : (
            <div className="overflow-hidden rounded-xl bg-card shadow-card">
              <ProjectsTable projects={items} title={renderTitle} />
            </div>
          )}
        </div>
        <TablePagination
          page={page}
          pageSize={pageSize}
          defaultSize={PROJECTS_PAGE_SIZE_DEFAULT}
          total={query.data.total}
          pageCount={query.data.pageCount}
          noun={NOUN}
          pending={pending}
          className="rounded-xl border-t-0 bg-card shadow-card"
        />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ProjectsFilters filter={filter} onChange={changeFilter} />
        <p
          aria-live="polite"
          className="ml-auto min-w-20 text-right text-muted-foreground text-sm tabular-nums"
        >
          {total === undefined ? "" : plural(total, ...NOUN)}
        </p>
        <ToggleGroup
          type="single"
          value={view}
          onValueChange={(value) => {
            if (value) changeView(value as ProjectsView);
          }}
          aria-label="View"
        >
          <ToggleGroupItem value="cards" title="Cards">
            <LayoutGridIcon aria-hidden="true" />
            <span className="max-sm:sr-only">Cards</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="table" title="Table">
            <Rows3Icon aria-hidden="true" />
            <span className="max-sm:sr-only">Table</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <section
        aria-label="Project list"
        aria-busy={query.isPending || pending || undefined}
        className="flex min-h-57 min-w-0 flex-col gap-4"
      >
        {body}
      </section>
    </div>
  );
}

function ProjectsFilters({
  filter,
  onChange,
}: {
  filter: ProjectsFilter;
  onChange: (next: ProjectsFilter) => void;
}) {
  const [input, setInput] = useState(filter.q);
  const q = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);
  const latest = useRef({ filter, onChange });
  latest.current = { filter, onChange };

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

  return (
    <search aria-label="Filter projects" className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-60">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Search projects"
          placeholder="Search projects"
          value={input}
          maxLength={STUDIO_LIMITS.search}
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
      <Select
        value={filter.status}
        onValueChange={(value) =>
          onChange({ ...filter, status: value as StudioProjectStatusFilter })
        }
      >
        <SelectTrigger aria-label="Status" className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STUDIO_PROJECT_STATUS_FILTERS.map((status) => (
            <SelectItem key={status} value={status}>
              {STATUS_FILTER_LABELS[status]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={filter.stage ?? ALL_STAGES}
        onValueChange={(value) =>
          onChange({
            ...filter,
            stage: value === ALL_STAGES ? null : (value as ProjectsFilter["stage"]),
          })
        }
      >
        <SelectTrigger aria-label="Stage" className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_STAGES}>Every stage</SelectItem>
          {PROGRESS_STEPS.map((stage) => (
            <SelectItem key={stage} value={stage}>
              {PROGRESS_STEP_LABELS[stage]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </search>
  );
}
