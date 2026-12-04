import {
  CreateStudioProjectRequestSchema,
  CreateStudioSourceRequestSchema,
  PageStudioProjectsQuerySchema,
  routes,
  SetStudioPipelineRequestSchema,
  UpdateStudioProjectRequestSchema,
} from "@loomcast/contracts";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { ModuleDeps } from "../../deps";
import { notFound, validationFailed } from "../../lib/errors";
import { idParam, issueDetails, readJson } from "../../lib/http";
import type { AppEnv } from "../../types";
import { serviceFor } from "../content/support";
import { userStudioActor } from "./actor";
import { createStudioService, type StudioService, type StudioServiceDeps } from "./service";

export {
  actorColumns,
  STUDIO_SYSTEM_ACTOR,
  type StudioActor,
  toActorRef,
  userStudioActor,
} from "./actor";
export type { PipelineService } from "./pipeline";
export {
  archivedProject,
  type CreateProjectOptions,
  type CreateProjectResult,
  findProjectRow,
  type ProjectsService,
  projectNotFound,
  writableProject,
} from "./projects";
export { mergeReported, reportedSteps } from "./reported";
export { createStudioService, type StudioService, type StudioServiceDeps } from "./service";
export {
  findSourceRow,
  type InsertedSource,
  type SourcesService,
  sourceNotFound,
} from "./sources";

/** The app's studio service (one per deps object), for the REST routes, MCP tools and job hooks. */
export function studioServiceFor(deps: StudioServiceDeps): StudioService {
  return serviceFor(deps, "studio", () => createStudioService(deps));
}

/** Parses the query string with `schema`; 400 `validation_failed` otherwise. */
function readQuery<S extends z.ZodType>(c: Context<AppEnv>, schema: S): z.output<S> {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) throw validationFailed(issueDetails(parsed.error));
  return parsed.data;
}

const projectNotFound = () => notFound("No studio project has that id.");

/** Studio projects, their sources, runs, artifacts, notes and comments. */
export function register(app: Hono<AppEnv>, deps: ModuleDeps): Hono<AppEnv> {
  const studio = studioServiceFor(deps);
  const router = new Hono<AppEnv>();

  router.get(routes["studio.projects.page"].path, async (c) => {
    userStudioActor(c);
    const query = readQuery(c, PageStudioProjectsQuerySchema);
    const page = await studio.projects.page(idParam(c, "workspaceId"), query);
    if (page === null) throw notFound("Workspace not found.");
    return c.json(page, 200);
  });

  router.post(routes["studio.projects.create"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateStudioProjectRequestSchema);
    const { project } = await studio.projects.create(idParam(c, "workspaceId"), input, actor);
    return c.json(project, 201);
  });

  router.get(routes["studio.projects.get"].path, async (c) => {
    userStudioActor(c);
    const detail = await studio.projects.detail(idParam(c));
    if (detail === null) throw projectNotFound();
    return c.json(detail, 200);
  });

  router.patch(routes["studio.projects.update"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, UpdateStudioProjectRequestSchema);
    return c.json(await studio.projects.update(idParam(c), input, actor), 200);
  });

  router.put(routes["studio.projects.setPipeline"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, SetStudioPipelineRequestSchema);
    return c.json(await studio.pipeline.set(idParam(c), input, actor), 200);
  });

  router.post(routes["studio.projects.archive"].path, async (c) => {
    return c.json(await studio.projects.archive(idParam(c), userStudioActor(c)), 200);
  });

  router.post(routes["studio.projects.restore"].path, async (c) => {
    return c.json(await studio.projects.restore(idParam(c), userStudioActor(c)), 200);
  });

  router.post(routes["studio.sources.create"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateStudioSourceRequestSchema);
    const { source } = await studio.sources.create(idParam(c), input, actor);
    return c.json(source, 201);
  });

  router.delete(routes["studio.sources.delete"].path, async (c) => {
    await studio.sources.delete(idParam(c), userStudioActor(c));
    return c.body(null, 204);
  });

  app.route("/", router);
  return router;
}
