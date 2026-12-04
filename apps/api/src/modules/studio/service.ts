import type { Database } from "@loomcast/db";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import type { Logger } from "../../lib/logger";
import type { AssetsService } from "../assets/service";
import { type ArtifactsService, createArtifactsService } from "./artifacts";
import { createStudioChanges } from "./changes";
import { type CommentsService, createCommentsService } from "./comments";
import type { StudioContext } from "./context";
import { createItemsService, type ItemsService } from "./items";
import { createNotesService, type NotesService } from "./notes";
import { createPipelineService, type PipelineService } from "./pipeline";
import { createProjectsService, type ProjectsService } from "./projects";
import { createRunsService, type RunExecutor, type RunsService } from "./runs";
import { createSourcesService, type SourcesService } from "./sources";

export interface StudioServiceDeps {
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  assets: AssetsService;
  /** Executes the runs Loomcast starts; without one, runs stay `queued`. */
  runExecutor?: RunExecutor;
}

/** Leaves every run `queued`, with no job. */
const NO_EXECUTOR: RunExecutor = {
  async enqueue() {
    return { jobId: null };
  },
  async cancel() {},
};

/**
 * Studio projects: one production each, with its sources, tool runs and their artifacts, notes,
 * comments, linked Library items and ten-stage pipeline. The REST routes, the MCP tools and the
 * job hooks all write through it.
 */
export interface StudioService {
  projects: ProjectsService;
  pipeline: PipelineService;
  sources: SourcesService;
  runs: RunsService;
  artifacts: ArtifactsService;
  notes: NotesService;
  comments: CommentsService;
  items: ItemsService;
}

export function createStudioService(deps: StudioServiceDeps): StudioService {
  const ctx: StudioContext = {
    db: deps.db,
    bus: deps.bus,
    clock: deps.clock,
    logger: deps.logger,
    assets: deps.assets,
    changes: createStudioChanges(deps.bus),
  };
  const projects = createProjectsService(ctx);
  return {
    projects,
    pipeline: createPipelineService(ctx, projects.get),
    sources: createSourcesService(ctx),
    runs: createRunsService(ctx, deps.runExecutor ?? NO_EXECUTOR),
    artifacts: createArtifactsService(ctx),
    notes: createNotesService(ctx),
    comments: createCommentsService(ctx),
    items: createItemsService(ctx, projects.get),
  };
}
