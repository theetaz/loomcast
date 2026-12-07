import {
  ApproveStudioReviewRequestSchema,
  CreateStudioArtifactUploadRequestSchema,
  CreateStudioCommentRequestSchema,
  CreateStudioLibraryItemRequestSchema,
  CreateStudioNoteRequestSchema,
  CreateStudioProjectRequestSchema,
  CreateStudioRunRequestSchema,
  CreateStudioSkillRunRequestSchema,
  CreateStudioSourceRequestSchema,
  CreateStudioTextArtifactRequestSchema,
  PageStudioProjectsQuerySchema,
  RequestStudioChangesRequestSchema,
  RequestStudioReviewRequestSchema,
  routes,
  SetStudioPipelineRequestSchema,
  StopStudioPlanRequestSchema,
  UpdateStudioArtifactRequestSchema,
  UpdateStudioNoteRequestSchema,
  UpdateStudioProjectRequestSchema,
} from "@loomcast/contracts";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { ModuleDeps } from "../../deps";
import { notFound, validationFailed } from "../../lib/errors";
import { idParam, issueDetails, readJson } from "../../lib/http";
import type { AppEnv } from "../../types";
import { contentServiceFor } from "../content";
import { serviceFor } from "../content/support";
import { createJobLifecycle } from "../jobs/lifecycle";
import { userStudioActor } from "./actor";
import { createRunExecutor } from "./executor";
import { createStudioService, type StudioService } from "./service";

export {
  actorColumns,
  STUDIO_SYSTEM_ACTOR,
  type StudioActor,
  toActorRef,
  userStudioActor,
} from "./actor";
export {
  type AddArtifactInput,
  type AddedArtifact,
  type ArtifactsService,
  artifactKindOf,
  artifactNotFound,
  findArtifactRow,
  type UploadArtifactInput,
} from "./artifacts";
export { type CommentsService, commentNotFound } from "./comments";
export { createRunExecutor } from "./executor";
export { type ItemsService, linkItemTx } from "./items";
export { type NotesService, noteNotFound, type UpdateNoteOptions } from "./notes";
export type { PipelineService } from "./pipeline";
export type { PlansService, SetPlanInput, UpdatePlanStepInput } from "./plans";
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
export { type RequestedReview, type ReviewsService, reviewNotFound } from "./reviews";
export type {
  CreateRunInput,
  RecordRunInput,
  RunExecutor,
  RunStatePatch,
  RunsService,
} from "./runs";
export { createStudioService, type StudioService, type StudioServiceDeps } from "./service";
export {
  factsFromRunData,
  findSourceRow,
  type InsertedSource,
  mergeSourceFactsTx,
  type SourcesService,
  sourceNotFound,
} from "./sources";

/**
 * The app's studio service (one per deps object), for the REST routes, MCP tools and job hooks.
 * Its runs go to `createRunExecutor(deps)`.
 */
export function studioServiceFor(deps: ModuleDeps): StudioService {
  return serviceFor(deps, "studio", () =>
    createStudioService({
      ...deps,
      runExecutor: createRunExecutor(deps),
      content: contentServiceFor(deps),
      cancelJob: async (jobId) => {
        await createJobLifecycle(deps).requestCancel(jobId);
      },
    }),
  );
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

  router.put(routes["studio.projects.linkItem"].path, async (c) => {
    const actor = userStudioActor(c);
    return c.json(await studio.items.link(idParam(c), idParam(c, "itemId"), actor), 200);
  });

  router.delete(routes["studio.projects.unlinkItem"].path, async (c) => {
    const actor = userStudioActor(c);
    return c.json(await studio.items.unlink(idParam(c), idParam(c, "itemId"), actor), 200);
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

  router.post(routes["studio.runs.create"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateStudioRunRequestSchema);
    const started = await studio.runs.start({ ...input, studioProjectId: idParam(c) }, actor);
    return c.json(started, started.reused ? 200 : 201);
  });

  router.post(routes["studio.skillRuns.create"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateStudioSkillRunRequestSchema);
    const run = await studio.runs.runSkill({ ...input, studioProjectId: idParam(c) }, actor);
    return c.json(run, 201);
  });

  router.post(routes["studio.runs.review"].path, async (c) => {
    const { run, reused } = await studio.runs.review(idParam(c), userStudioActor(c));
    return c.json(run, reused ? 200 : 201);
  });

  router.post(routes["studio.runs.retryNow"].path, async (c) => {
    return c.json(await studio.runs.retryNow(idParam(c), userStudioActor(c)), 200);
  });

  router.get(routes["studio.runs.get"].path, async (c) => {
    userStudioActor(c);
    const detail = await studio.runs.get(idParam(c));
    if (detail === null) throw notFound("No studio run has that id.");
    return c.json(detail, 200);
  });

  router.post(routes["studio.runs.cancel"].path, async (c) => {
    return c.json(await studio.runs.cancel(idParam(c), userStudioActor(c)), 200);
  });

  router.get(routes["studio.artifacts.get"].path, async (c) => {
    userStudioActor(c);
    const artifact = await studio.artifacts.get(idParam(c));
    if (artifact === null) throw notFound("No studio artifact has that id.");
    return c.json(artifact, 200);
  });

  router.post(routes["studio.artifacts.createUpload"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateStudioArtifactUploadRequestSchema);
    const { artifact, upload } = await studio.artifacts.upload(
      { ...input, studioProjectId: idParam(c) },
      actor,
    );
    return c.json({ artifact, upload }, 201);
  });

  router.post(routes["studio.artifacts.finalize"].path, async (c) => {
    return c.json(await studio.artifacts.finalize(idParam(c), userStudioActor(c)), 200);
  });

  router.patch(routes["studio.artifacts.update"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, UpdateStudioArtifactRequestSchema);
    return c.json(await studio.artifacts.update(idParam(c), input, actor), 200);
  });

  router.post(routes["studio.artifacts.createText"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateStudioTextArtifactRequestSchema);
    return c.json(await studio.scripts.createText(idParam(c), input, actor), 201);
  });

  router.post(routes["studio.artifacts.markFinal"].path, async (c) => {
    return c.json(await studio.scripts.markFinal(idParam(c), userStudioActor(c)), 201);
  });

  router.post(routes["studio.artifacts.toLibrary"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateStudioLibraryItemRequestSchema);
    return c.json(await studio.library.toLibrary(idParam(c), input, actor), 201);
  });

  router.delete(routes["studio.artifacts.delete"].path, async (c) => {
    await studio.artifacts.delete(idParam(c), userStudioActor(c));
    return c.body(null, 204);
  });

  router.post(routes["studio.notes.create"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateStudioNoteRequestSchema);
    return c.json(await studio.notes.create(idParam(c), input, actor), 201);
  });

  router.patch(routes["studio.notes.update"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, UpdateStudioNoteRequestSchema);
    return c.json(await studio.notes.update(idParam(c), input, actor), 200);
  });

  router.delete(routes["studio.notes.delete"].path, async (c) => {
    await studio.notes.delete(idParam(c), userStudioActor(c));
    return c.body(null, 204);
  });

  router.post(routes["studio.comments.create"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateStudioCommentRequestSchema);
    return c.json(await studio.comments.create(idParam(c), input, actor), 201);
  });

  router.post(routes["studio.comments.resolve"].path, async (c) => {
    return c.json(await studio.comments.resolve(idParam(c), userStudioActor(c)), 200);
  });

  router.post(routes["studio.comments.reopen"].path, async (c) => {
    return c.json(await studio.comments.reopen(idParam(c), userStudioActor(c)), 200);
  });

  router.get(routes["studio.reviews.list"].path, async (c) => {
    userStudioActor(c);
    const reviews = await studio.reviews.list(idParam(c));
    if (reviews === null) throw projectNotFound();
    return c.json({ items: reviews }, 200);
  });

  router.post(routes["studio.reviews.request"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, RequestStudioReviewRequestSchema);
    const { review, created } = await studio.reviews.request(idParam(c), input, actor);
    return c.json(review, created ? 201 : 200);
  });

  router.post(routes["studio.reviews.approve"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, ApproveStudioReviewRequestSchema);
    return c.json(await studio.reviews.approve(idParam(c), input, actor), 200);
  });

  router.post(routes["studio.projects.stopPlan"].path, async (c) => {
    userStudioActor(c);
    const input = await readJson(c, StopStudioPlanRequestSchema);
    return c.json(await studio.plans.stop(idParam(c), input), 200);
  });

  router.post(routes["studio.reviews.requestChanges"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, RequestStudioChangesRequestSchema);
    return c.json(await studio.reviews.requestChanges(idParam(c), input, actor), 200);
  });

  // A linked item's new progress report changes the project's stages.
  const unsubscribe = deps.bus.subscribe("content.progress.updated", async (event) => {
    await studio.projects.itemChanged(event.payload.progress.itemId);
  });
  deps.lifecycle.onClose(unsubscribe);

  app.route("/", router);
  return router;
}
