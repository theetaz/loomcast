import {
  IdSchema,
  type PageStudioProjectsQuery,
  ProgressStepKeySchema,
  SkillNameSchema,
  STUDIO_LIMITS,
  STUDIO_PROJECT_STATUS_FILTERS,
  type StudioProjectStatusFilter,
} from "@loomcast/contracts";
import { z } from "zod";
import { type PageSize, pageParam, sizeParam } from "@/lib/page-search";

/** Projects per page, in cards and in the table, unless the address asks for another size. */
export const PROJECTS_PAGE_SIZE_DEFAULT: PageSize = 15;

/** The list shows active projects unless the address asks for others. */
export const DEFAULT_PROJECT_STATUS: StudioProjectStatusFilter = "active";

export const PROJECT_VIEWS = ["cards", "table"] as const;
export type ProjectsView = (typeof PROJECT_VIEWS)[number];

export const STATUS_FILTER_LABELS: Record<StudioProjectStatusFilter, string> = {
  active: "Active",
  done: "Done",
  archived: "Archived",
  all: "All",
};

// The router parses search values as JSON first, so `q=2026` arrives as a number.
const textParam = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim().slice(0, STUDIO_LIMITS.search))
  .pipe(z.string().min(1));

/**
 * The projects list's address. Every value is optional and a bad one is dropped rather than
 * failing the page, so an old or edited link still opens.
 */
export const ProjectsSearchSchema = z.object({
  q: textParam.optional().catch(undefined),
  status: z.enum(STUDIO_PROJECT_STATUS_FILTERS).optional().catch(undefined),
  stage: ProgressStepKeySchema.optional().catch(undefined),
  view: z.enum(PROJECT_VIEWS).optional().catch(undefined),
  page: pageParam,
  size: sizeParam,
  /**
   * `new=1` opens the New project dialog, with `skill` chosen when it names one (the skills
   * catalogue's Use). Both leave the address once the dialog is open.
   */
  new: z
    .unknown()
    .transform((value) => (value === 1 || value === true || value === "1" ? true : undefined))
    .optional(),
  skill: SkillNameSchema.optional().catch(undefined),
});
export type ProjectsSearch = z.infer<typeof ProjectsSearchSchema>;

/** What the list shows, with the defaults filled in. */
export interface ProjectsFilter {
  q: string;
  status: StudioProjectStatusFilter;
  stage: PageStudioProjectsQuery["stage"] | null;
}

export function filterFromSearch(search: ProjectsSearch): ProjectsFilter {
  return {
    q: search.q ?? "",
    status: search.status ?? DEFAULT_PROJECT_STATUS,
    stage: search.stage ?? null,
  };
}

/**
 * The address for a filter; defaults are left out so plain links stay plain. A new filter starts
 * on the first page; the view and the page size are kept.
 */
export function searchFromFilter(
  filter: ProjectsFilter,
  keep: Pick<ProjectsSearch, "view" | "size">,
): ProjectsSearch {
  return {
    ...(keep.view ? { view: keep.view } : {}),
    ...(keep.size ? { size: keep.size } : {}),
    ...(filter.q ? { q: filter.q } : {}),
    ...(filter.status !== DEFAULT_PROJECT_STATUS ? { status: filter.status } : {}),
    ...(filter.stage ? { stage: filter.stage } : {}),
  };
}

/** Whether the list is narrowed beyond its default (active projects, every stage, no words). */
export function hasFilters(filter: ProjectsFilter): boolean {
  return filter.q !== "" || filter.status !== DEFAULT_PROJECT_STATUS || filter.stage !== null;
}

/** The `studio.projects.page` query for a filter and page. */
export function pageQuery(
  filter: ProjectsFilter,
  page: number,
  pageSize: number,
): PageStudioProjectsQuery {
  return {
    page,
    pageSize,
    status: filter.status,
    ...(filter.q ? { q: filter.q } : {}),
    ...(filter.stage ? { stage: filter.stage } : {}),
  };
}

/**
 * The project page's tabs. Chat and Discussion are tabs only under `lg`; from `lg` up they share
 * the side column beside the tabs instead.
 */
export const PROJECT_TABS = ["workspace", "pipeline", "outputs", "discussion", "chat"] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

export const ProjectSearchSchema = z.object({
  tab: z.enum(PROJECT_TABS).optional().catch(undefined),
  /** An output to open, from a copied link. */
  artifact: IdSchema.optional().catch(undefined),
  /** The stage open under the stage map; without it, the one waiting for review or the current. */
  stage: ProgressStepKeySchema.optional().catch(undefined),
});
export type ProjectSearch = z.infer<typeof ProjectSearchSchema>;
