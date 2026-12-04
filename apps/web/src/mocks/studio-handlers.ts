import {
  type ApiError,
  type AssetDetail,
  DEFAULT_STUDIO_PROJECT_SORT,
  isActiveStudioRunStatus,
  PageStudioProjectsQuerySchema,
  PROGRESS_STEPS,
  routes,
  type StudioProject,
  type StudioProjectSort,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { z } from "zod";
import { type MockDb, publish } from "./db";
import { type MockStudio, studioSeed, toStudioRunSummary } from "./studio";

// The mock API of Studio > Projects, over the fixtures in `studio.ts`. It answers like the API
// in section 7 of the studio spec: the same statuses, the same 404 and 409 rules, and the live
// events the server publishes after each write.

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

function apiError(status: number, code: string, message: string, details?: unknown) {
  return HttpResponse.json<ApiError>(
    { error: { code, message, ...(details === undefined ? {} : { details }) } },
    { status },
  );
}

const unauthorized = () => apiError(401, "unauthorized", "Sign in to continue.");

function invalid(error: z.ZodError, status = 400) {
  return apiError(
    status,
    "validation_failed",
    error.issues[0]?.message ?? "The request is not valid.",
    error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  );
}

const studioByDb = new WeakMap<MockDb, MockStudio>();

function emptyStudio(): MockStudio {
  return {
    projects: [],
    sources: [],
    runs: [],
    artifacts: [],
    notes: [],
    comments: [],
    runLogs: {},
  };
}

/** The studio rows the mock API keeps for `db`; empty until a test or the demo seeds them. */
export function mockStudioOf(db: MockDb): MockStudio {
  let studio = studioByDb.get(db);
  if (!studio) {
    studio = emptyStudio();
    studioByDb.set(db, studio);
  }
  return studio;
}

/**
 * Puts `studio` behind the mock API of `db`. The files of its artifacts join `db.assets`, so
 * `assets.url` serves them like any other stored file.
 */
export function seedStudio(db: MockDb, studio: MockStudio): MockStudio {
  studioByDb.set(db, studio);
  for (const artifact of studio.artifacts) {
    const asset = artifact.asset;
    if (asset && !db.assets.some((entry) => entry.id === asset.id)) {
      db.assets.push({ ...asset, alignment: null } satisfies AssetDetail);
    }
  }
  return studio;
}

/** Mock mode: the fixture projects in the first workspace. */
export function seedStudioDemo(db: MockDb, now = Date.now()) {
  const workspace = db.workspaces[0];
  if (workspace) seedStudio(db, studioSeed(workspace.id, now));
}

/** A project's counts and newest active run, from the rows as they are now. */
export function recountStudioProject(studio: MockStudio, project: StudioProject): StudioProject {
  const runs = studio.runs.filter((run) => run.studioProjectId === project.id);
  const active = runs
    .filter((run) => isActiveStudioRunStatus(run.status))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return {
    ...project,
    counts: {
      sources: studio.sources.filter((source) => source.studioProjectId === project.id).length,
      runs: runs.length,
      activeRuns: runs.filter((run) => isActiveStudioRunStatus(run.status)).length,
      artifacts: studio.artifacts.filter((artifact) => artifact.studioProjectId === project.id)
        .length,
      notes: studio.notes.filter((note) => note.studioProjectId === project.id).length,
      openComments: studio.comments.filter(
        (comment) => comment.studioProjectId === project.id && comment.resolvedAt === null,
      ).length,
    },
    activeRun: active ? toStudioRunSummary(active) : null,
  };
}

/**
 * Stores a project's new state with fresh counts and a new `updatedAt`, and publishes
 * `studio.project.updated` like the API after every write.
 */
export function touchStudioProject(
  db: MockDb,
  projectId: string,
  change: (project: StudioProject) => StudioProject = (project) => project,
): StudioProject | undefined {
  const studio = mockStudioOf(db);
  const index = studio.projects.findIndex((project) => project.id === projectId);
  const current = studio.projects[index];
  if (current === undefined) return undefined;
  const next = recountStudioProject(studio, {
    ...change(current),
    updatedAt: new Date().toISOString(),
  });
  studio.projects[index] = next;
  publish(db, { type: "studio.project.updated", payload: { project: next } });
  return next;
}

function compareProjects(sort: StudioProjectSort) {
  const descending = sort.startsWith("-");
  const key = descending ? sort.slice(1) : sort;
  const value = (project: StudioProject): string | number =>
    key === "title"
      ? project.title.toLowerCase()
      : key === "stage"
        ? PROGRESS_STEPS.indexOf(project.stage)
        : key === "created"
          ? project.createdAt
          : project.updatedAt;
  return (a: StudioProject, b: StudioProject) => {
    const left = value(a);
    const right = value(b);
    const order = left < right ? -1 : left > right ? 1 : 0;
    return descending ? -order : order;
  };
}

export function createStudioHandlers(db: MockDb) {
  const studio = () => mockStudioOf(db);

  return [
    http.get(path("studio.projects.page"), ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const workspace = db.workspaces.find(
        (entry) => entry.id === params.workspaceId || entry.slug === params.workspaceId,
      );
      if (!workspace) return apiError(404, "not_found", "No workspace has that id.");
      const parsed = PageStudioProjectsQuerySchema.safeParse(
        Object.fromEntries(new URL(request.url).searchParams),
      );
      if (!parsed.success) return invalid(parsed.error);
      const { q, status = "active", stage, sort = DEFAULT_STUDIO_PROJECT_SORT } = parsed.data;
      const words = q?.toLowerCase();
      const matching = studio()
        .projects.filter((project) => project.workspaceId === workspace.id)
        .filter((project) => status === "all" || project.status === status)
        .filter((project) => stage === undefined || project.stage === stage)
        .filter(
          (project) =>
            words === undefined ||
            project.title.toLowerCase().includes(words) ||
            (project.brief ?? "").toLowerCase().includes(words),
        )
        .sort(compareProjects(sort));
      const pageSize = parsed.data.pageSize ?? 50;
      const pageCount = Math.max(1, Math.ceil(matching.length / pageSize));
      const page = Math.min(parsed.data.page ?? 1, pageCount);
      return HttpResponse.json({
        items: matching.slice((page - 1) * pageSize, page * pageSize),
        total: matching.length,
        page,
        pageSize,
        pageCount,
      });
    }),
  ];
}
