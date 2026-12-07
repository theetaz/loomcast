import {
  CreateProjectFromResearchIdeaRequestSchema,
  CreateProjectFromResearchPostRequestSchema,
  CreateResearchPagesRequestSchema,
  CreateResearchScanRequestSchema,
  DropResearchFramesRequestSchema,
  ExtractResearchPostsRequestSchema,
  PutWorkspaceNicheRequestSchema,
  ResearchEventsQuerySchema,
  ResearchIdeasQuerySchema,
  ResearchLandscapeQuerySchema,
  ResearchPagesQuerySchema,
  ResearchPostsPageQuerySchema,
  ResearchPostsQuerySchema,
  ResearchTasksQuerySchema,
  routes,
  UpdateResearchIdeaRequestSchema,
  UpdateResearchIdeaSettingsRequestSchema,
  UpdateResearchPageRequestSchema,
  UpdateResearchSettingsRequestSchema,
} from "@loomcast/contracts";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { ModuleDeps } from "../../deps";
import { notFound, validationFailed } from "../../lib/errors";
import { idParam, issueDetails, readJson } from "../../lib/http";
import type { AppEnv } from "../../types";
import { userStudioActor } from "../studio/actor";
import type { ResearchCore } from "./core";

/** Parses the query string with `schema`; 400 `validation_failed` otherwise. */
export function readQuery<S extends z.ZodType>(c: Context<AppEnv>, schema: S): z.output<S> {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) throw validationFailed(issueDetails(parsed.error));
  return parsed.data;
}

export const workspaceNotFound = () => notFound("Workspace not found.");
const pageNotFound = () => notFound("No research page has that id.");
const taskNotFound = () => notFound("No research task has that id.");
const scanNotFound = () => notFound("No research scan has that id.");

/** The `research.*` and `niche.*` REST routes (spec 9a), all behind a session. */
export function registerResearchRoutes(
  app: Hono<AppEnv>,
  _deps: ModuleDeps,
  research: ResearchCore,
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get(routes["niche.get"].path, async (c) => {
    userStudioActor(c);
    const niche = await research.niche.get(idParam(c, "workspaceId"));
    if (niche === null) throw workspaceNotFound();
    return c.json(niche, 200);
  });

  router.put(routes["niche.put"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, PutWorkspaceNicheRequestSchema);
    const niche = await research.niche.put(idParam(c, "workspaceId"), input, actor);
    if (niche === null) throw workspaceNotFound();
    return c.json(niche, 200);
  });

  router.get(routes["research.landscape"].path, async (c) => {
    userStudioActor(c);
    const query = readQuery(c, ResearchLandscapeQuerySchema);
    const landscape = await research.landscape(idParam(c, "workspaceId"), query);
    if (landscape === null) throw workspaceNotFound();
    return c.json(landscape, 200);
  });

  router.get(routes["research.ideas.list"].path, async (c) => {
    userStudioActor(c);
    const query = readQuery(c, ResearchIdeasQuerySchema);
    const ideas = await research.ideas.list(idParam(c, "workspaceId"), query);
    if (ideas === null) throw workspaceNotFound();
    return c.json(ideas, 200);
  });

  router.post(routes["research.ideas.run"].path, async (c) => {
    const actor = userStudioActor(c);
    const run = await research.ideas.runNow(idParam(c, "workspaceId"), actor);
    if (run === null) throw workspaceNotFound();
    return c.json(run, 201);
  });

  router.patch(routes["research.ideas.settings"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, UpdateResearchIdeaSettingsRequestSchema);
    const settings = await research.ideas.updateSettings(idParam(c, "workspaceId"), input, actor);
    if (settings === null) throw workspaceNotFound();
    return c.json(settings, 200);
  });

  router.patch(routes["research.ideas.update"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, UpdateResearchIdeaRequestSchema);
    const idea = await research.ideas.update(idParam(c), input, actor);
    if (idea === null) throw notFound("No research idea has that id.");
    return c.json(idea, 200);
  });

  router.post(routes["research.ideas.toProject"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateProjectFromResearchIdeaRequestSchema);
    const created = await research.ideas.toProject(idParam(c), input, actor);
    if (created === null) throw notFound("No research idea has that id.");
    return c.json(created, 201);
  });

  router.get(routes["research.pages.list"].path, async (c) => {
    userStudioActor(c);
    const query = readQuery(c, ResearchPagesQuerySchema);
    const items = await research.pages.list(idParam(c, "workspaceId"), query);
    if (items === null) throw workspaceNotFound();
    return c.json({ items }, 200);
  });

  router.post(routes["research.pages.create"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateResearchPagesRequestSchema);
    const pages = await research.pages.create(idParam(c, "workspaceId"), input, actor);
    if (pages === null) throw workspaceNotFound();
    return c.json({ pages }, 201);
  });

  router.get(routes["research.pages.get"].path, async (c) => {
    userStudioActor(c);
    const detail = await research.pages.detail(idParam(c));
    if (detail === null) throw pageNotFound();
    return c.json(detail, 200);
  });

  router.get(routes["research.pages.history"].path, async (c) => {
    userStudioActor(c);
    const history = await research.pages.history(idParam(c));
    if (history === null) throw pageNotFound();
    return c.json(history, 200);
  });

  router.get(routes["research.pages.schedule"].path, async (c) => {
    userStudioActor(c);
    const schedule = await research.pages.schedule(idParam(c));
    if (schedule === null) throw pageNotFound();
    return c.json(schedule, 200);
  });

  router.patch(routes["research.pages.update"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, UpdateResearchPageRequestSchema);
    const page = await research.pages.update(idParam(c), input, actor);
    if (page === null) throw pageNotFound();
    return c.json(page, 200);
  });

  router.delete(routes["research.pages.delete"].path, async (c) => {
    const actor = userStudioActor(c);
    if (!(await research.pages.remove(idParam(c), actor))) throw pageNotFound();
    return c.body(null, 204);
  });

  router.post(routes["research.pages.scan"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateResearchScanRequestSchema);
    const scan = await research.scans.create(idParam(c), input, actor);
    if (scan === null) throw pageNotFound();
    return c.json(scan, 201);
  });

  router.post(routes["research.pages.refresh"].path, async (c) => {
    const actor = userStudioActor(c);
    const scan = await research.scans.refresh(idParam(c), actor);
    if (scan === null) throw pageNotFound();
    return c.json(scan, 201);
  });

  router.get(routes["research.scans.get"].path, async (c) => {
    userStudioActor(c);
    const detail = await research.scans.get(idParam(c));
    if (detail === null) throw scanNotFound();
    return c.json(detail, 200);
  });

  router.post(routes["research.scans.cancel"].path, async (c) => {
    const actor = userStudioActor(c);
    const scan = await research.scans.cancel(idParam(c), actor);
    if (scan === null) throw scanNotFound();
    return c.json(scan, 200);
  });

  router.get(routes["research.posts.list"].path, async (c) => {
    userStudioActor(c);
    const query = readQuery(c, ResearchPostsQuerySchema);
    const page = await research.posts.list(idParam(c, "workspaceId"), query);
    if (page === null) throw workspaceNotFound();
    return c.json(page, 200);
  });

  router.get(routes["research.posts.page"].path, async (c) => {
    userStudioActor(c);
    const query = readQuery(c, ResearchPostsPageQuerySchema);
    const page = await research.posts.page(idParam(c, "workspaceId"), query);
    if (page === null) throw workspaceNotFound();
    return c.json(page, 200);
  });

  router.get(routes["research.events.list"].path, async (c) => {
    userStudioActor(c);
    const query = readQuery(c, ResearchEventsQuerySchema);
    const page = await research.events(idParam(c, "workspaceId"), query);
    if (page === null) throw workspaceNotFound();
    return c.json(page, 200);
  });

  // Before `research.posts.get`, whose `:id` would take "extract".
  router.post(routes["research.posts.extract"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, ExtractResearchPostsRequestSchema);
    return c.json(await research.posts.extract(input, actor, { interactive: true }), 200);
  });

  router.get(routes["research.posts.get"].path, async (c) => {
    userStudioActor(c);
    const detail = await research.posts.get(idParam(c));
    if (detail === null) throw notFound("No research post has that id.");
    return c.json(detail, 200);
  });

  router.post(routes["research.posts.toKnowledge"].path, async (c) => {
    const actor = userStudioActor(c);
    const saved = await research.posts.toKnowledge(idParam(c), actor);
    if (saved === null) throw notFound("No research post has that id.");
    return c.json(saved, 200);
  });

  router.post(routes["research.posts.toProject"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateProjectFromResearchPostRequestSchema);
    const created = await research.posts.toProject(idParam(c), input, actor);
    if (created === null) throw notFound("No research post has that id.");
    // 201 for a repeat too: the contract fixes one status per route.
    return c.json(created, 201);
  });

  router.get(routes["studio.projects.research"].path, async (c) => {
    userStudioActor(c);
    const found = await research.posts.forProject(idParam(c));
    if (found === null) throw notFound("No studio project has that id.");
    return c.json(found, 200);
  });

  router.get(routes["research.tasks.list"].path, async (c) => {
    userStudioActor(c);
    const query = readQuery(c, ResearchTasksQuerySchema);
    const page = await research.tasks.list(idParam(c, "workspaceId"), query);
    if (page === null) throw workspaceNotFound();
    return c.json(page, 200);
  });

  router.get(routes["research.tasks.get"].path, async (c) => {
    userStudioActor(c);
    const task = await research.tasks.get(idParam(c));
    if (task === null) throw taskNotFound();
    return c.json(task, 200);
  });

  router.post(routes["research.tasks.cancel"].path, async (c) => {
    const actor = userStudioActor(c);
    const task = await research.tasks.cancel(idParam(c), actor);
    if (task === null) throw taskNotFound();
    return c.json(task, 200);
  });

  router.post(routes["research.tasks.retryNow"].path, async (c) => {
    const actor = userStudioActor(c);
    const task = await research.tasks.retryNow(idParam(c), actor);
    if (task === null) throw taskNotFound();
    return c.json(task, 200);
  });

  router.get(routes["research.usage"].path, async (c) => {
    userStudioActor(c);
    const usage = await research.usage.get(idParam(c, "workspaceId"));
    if (usage === null) throw workspaceNotFound();
    return c.json(usage, 200);
  });

  router.patch(routes["research.settings"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, UpdateResearchSettingsRequestSchema);
    const usage = await research.usage.update(idParam(c, "workspaceId"), input, actor);
    if (usage === null) throw workspaceNotFound();
    return c.json(usage, 200);
  });

  router.post(routes["research.frames.drop"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, DropResearchFramesRequestSchema);
    const dropped = await research.usage.dropFrames(idParam(c, "workspaceId"), input, actor);
    if (dropped === null) throw workspaceNotFound();
    return c.json(dropped, 200);
  });

  app.route("/", router);
  return router;
}
