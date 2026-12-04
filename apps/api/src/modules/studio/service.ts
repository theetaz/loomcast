import type { Database } from "@loomcast/db";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import type { Logger } from "../../lib/logger";
import type { AssetsService } from "../assets/service";
import { createStudioChanges } from "./changes";
import type { StudioContext } from "./context";
import { createPipelineService, type PipelineService } from "./pipeline";
import { createProjectsService, type ProjectsService } from "./projects";
import { createSourcesService, type SourcesService } from "./sources";

export interface StudioServiceDeps {
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  assets: AssetsService;
}

/**
 * Studio projects: one production each, with its sources, tool runs and their artifacts, notes,
 * comments, linked Library items and ten-stage pipeline. The REST routes, the MCP tools and the
 * job hooks all write through it.
 */
export interface StudioService {
  projects: ProjectsService;
  pipeline: PipelineService;
  sources: SourcesService;
}

export function createStudioService(deps: StudioServiceDeps): StudioService {
  const ctx: StudioContext = {
    db: deps.db,
    bus: deps.bus,
    clock: deps.clock,
    logger: deps.logger,
    assets: deps.assets,
    changes: createStudioChanges(),
  };
  const projects = createProjectsService(ctx);
  return {
    projects,
    pipeline: createPipelineService(ctx, projects.get),
    sources: createSourcesService(ctx),
  };
}
