import type { Database } from "@loomcast/db";
import type { CapacityReader, Presence } from "../../deps";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import type { Logger } from "../../lib/logger";
import type { AssetsService } from "../assets/service";
import type { ContentService } from "../content";
import type { JobsService } from "../jobs/service";
import { type ArtifactsService, createArtifactsService } from "./artifacts";
import { createStudioChanges } from "./changes";
import { type CommentsService, createCommentsService } from "./comments";
import type { StudioContext } from "./context";
import { createItemsService, type ItemsService } from "./items";
import { createLibraryService, type LibraryService } from "./library";
import { NO_CAPACITY, OFFLINE_PRESENCE, type RunLive } from "./live";
import { createNotesService, type NotesService } from "./notes";
import { createPipelineService, type PipelineService } from "./pipeline";
import { createPlansService, type PlansService } from "./plans";
import { createProjectsService, type ProjectsService } from "./projects";
import { createReviewsService, type ReviewsService } from "./reviews";
import { createRunsService, type RunExecutor, type RunsService } from "./runs";
import { createScriptsService, type ScriptsService } from "./scripts";
import { createSourcesService, type SourcesService } from "./sources";

export interface StudioServiceDeps {
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  assets: AssetsService;
  /** Executes the runs Loomcast starts; without one, runs stay `queued`. */
  runExecutor?: RunExecutor;
  /** Which studio agents are connected; without it every device reads offline. */
  presence?: Presence;
  /** Why queued jobs wait; without it every queued run waits for an agent. */
  capacity?: CapacityReader;
  /** Queues the jobs of reviews and skill runs; without it they stay `queued` with no job. */
  jobs?: Pick<JobsService, "enqueue" | "releaseNow">;
  /** Makes Library items for "Send to Library"; without it that answers 503. */
  content?: Pick<ContentService, "create" | "createVersion">;
  /** Cancels a plan's chat turn when the owner stops the plan; without it nothing is cancelled. */
  cancelJob?: (jobId: string) => Promise<void>;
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
  /** Stage reviews: the owner approves a stage or asks for changes before the producer moves on. */
  reviews: ReviewsService;
  items: ItemsService;
  /** Text artifacts written in the app or by agents, and script versions. */
  scripts: ScriptsService;
  /** Sends a project's video or image to the Library as a draft item. */
  library: LibraryService;
  /** The project chat's plan: its steps, their status and stopping them. */
  plans: PlansService;
}

export function createStudioService(deps: StudioServiceDeps): StudioService {
  const live: RunLive = {
    presence: deps.presence ?? OFFLINE_PRESENCE,
    capacity: deps.capacity ?? NO_CAPACITY,
    clock: deps.clock,
  };
  const ctx: StudioContext = {
    db: deps.db,
    bus: deps.bus,
    clock: deps.clock,
    logger: deps.logger,
    assets: deps.assets,
    changes: createStudioChanges(deps.bus, live),
    live,
    jobs: deps.jobs ?? null,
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
    reviews: createReviewsService(ctx),
    items: createItemsService(ctx, projects.get),
    scripts: createScriptsService(ctx),
    library: createLibraryService(ctx, deps.content ?? null),
    plans: createPlansService(ctx, deps.cancelJob ?? (async () => {})),
  };
}
