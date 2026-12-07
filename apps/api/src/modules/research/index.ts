import type { Hono } from "hono";
import type { ModuleDeps } from "../../deps";
import type { AppEnv } from "../../types";
import { serviceFor } from "../content/support";
import { createResearchCore, type ResearchCore } from "./core";
import { registerResearchRoutes } from "./routes";
import { createResearchService, type ResearchService } from "./service";

export type { ResearchCoreDeps } from "./context";
export { createResearchCore, type ResearchCore } from "./core";
export {
  type Leaderboard,
  type LeaderboardVideo,
  median,
  type OwnTopicPost,
  outlierScore,
  topicLeaderboard,
} from "./math";
export { emptyNiche, loadNiche, type NicheService } from "./niche";
export {
  type AddVideosResult,
  createResearchService,
  type ResearchService,
  type ResearchServiceDeps,
  type SyncResult,
} from "./service";
export {
  type AccountWrite,
  discoveredVideos,
  recomputeAccounts,
  storeInstagramDiscovery,
  upsertAccount,
  upsertVideos,
  type VideoWrite,
} from "./store";

/**
 * The phase 1 research service: accounts, videos and the topic leaderboard of the legacy MCP
 * tools (`research.track_account`, `add_videos`, …).
 */
export function researchServiceFor(deps: ModuleDeps): ResearchService {
  return createResearchService({
    db: deps.db,
    clock: deps.clock,
    vault: deps.vault,
    platforms: deps.config.platforms,
    logger: deps.logger.child({ module: "research" }),
  });
}

/** The app's research core (one per deps object), for the REST routes, MCP tools and job hooks. */
export function researchCoreFor(deps: ModuleDeps): ResearchCore {
  return serviceFor(deps, "researchCore", () =>
    createResearchCore({
      db: deps.db,
      bus: deps.bus,
      clock: deps.clock,
      logger: deps.logger.child({ module: "research" }),
      assets: deps.assets,
      jobs: deps.jobs,
      kb: deps.kb,
      hooks: deps.hooks,
      scheduler: deps.scheduler,
      presence: deps.presence,
      capacity: deps.capacity,
      vault: deps.vault,
      platforms: deps.config.platforms,
      media: deps.storage.configured,
      ideas: { reddit: deps.config.ideas?.reddit ?? null },
    }),
  );
}

/** Research pages, posts, tasks, scans and the niche (spec 9a). */
export function register(app: Hono<AppEnv>, deps: ModuleDeps): Hono<AppEnv> {
  const research = researchCoreFor(deps);
  deps.scheduler.register("research.recompute", async ({ payload, logger }) => {
    const pages = await research.recompute(payload.workspaceId);
    logger.debug({ workspaceId: payload.workspaceId, pages }, "research recomputed");
  });
  deps.scheduler.register("research.refresh", async ({ payload, logger }) => {
    const swept = await research.refresh.sweep({ workspaceId: payload.workspaceId });
    if (swept.refreshed > 0 || swept.held > 0) logger.info(swept, "research pages refreshed");
  });
  deps.scheduler.register("research.metrics", async ({ payload, logger }) => {
    const swept = await research.metrics.sweep({ workspaceId: payload.workspaceId });
    if (swept.queued > 0) logger.info(swept, "research numbers refresh queued");
  });
  deps.scheduler.register("research.media", async ({ payload, logger }) => {
    const run =
      payload.pageId !== undefined
        ? await research.media.runPage(payload.pageId)
        : await research.media.sweep({ workspaceId: payload.workspaceId });
    if (run.stored + run.failed + run.avatars > 0) logger.info(run, "research media stored");
  });
  deps.scheduler.register("research.ideas", async ({ payload, logger, signal }) => {
    if (payload.runId !== undefined) {
      const run = await research.ideas.execute(payload.runId, signal);
      logger.info({ runId: payload.runId, status: run?.status ?? null }, "research ideas ranked");
      return;
    }
    const swept = await research.ideas.sweep({
      ...(payload.workspaceId === undefined ? {} : { workspaceId: payload.workspaceId }),
      signal,
    });
    if (swept.ran > 0) logger.info(swept, "research ideas ran");
  });
  deps.scheduler.register("research.thin_snapshots", async ({ logger }) => {
    logger.info(await research.thin(), "research snapshots thinned");
  });
  return registerResearchRoutes(app, deps, research);
}
