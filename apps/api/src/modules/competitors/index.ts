import {
  CreateCompetitorRequestSchema,
  routes,
  UpdateCompetitorRequestSchema,
} from "@loomcast/contracts";
import { type Context, Hono } from "hono";
import type { ModuleDeps } from "../../deps";
import { conflict, notFound } from "../../lib/errors";
import { clientIp, idParam, readJson } from "../../lib/http";
import type { AppEnv } from "../../types";
import { currentUser } from "../auth/guards";
import { createJobLifecycle } from "../jobs/lifecycle";
import type { KbActor } from "../kb/service";
import { type CompetitorsService, createCompetitorsService } from "./service";

export {
  type Discovery,
  discoverInstagramVideos,
  linkedVideos,
  type PickedVideo,
  rankVideos,
} from "./discovery";
export {
  advanceScan,
  advanceScansOfJob,
  insightsMarkdown,
  reportBody,
  scanAnalysisKey,
  scanReportKey,
} from "./progress";
export {
  COMPETITOR_SCANS_LIST_LIMIT,
  type CompetitorsService,
  type CompetitorsServiceDeps,
  createCompetitorsService,
  researchPageIds,
  scanVideoTitle,
  toCompetitor,
} from "./service";

const competitorNotFound = () => notFound("No competitor has that id.");
const scanNotFound = () => notFound("No competitor scan has that id.");

/** The competitors service of the app, built from its module deps. */
export function competitorsServiceFor(deps: ModuleDeps): CompetitorsService {
  return createCompetitorsService({
    db: deps.db,
    vault: deps.vault,
    platforms: deps.config.platforms,
    logger: deps.logger.child({ module: "competitors" }),
    jobs: deps.jobs,
    kb: deps.kb,
    lifecycle: createJobLifecycle(deps),
  });
}

/**
 * The Competitors endpoints, now a shim over Research (spec 12b, decision 3): a competitor is a
 * followed research page (`researchPageId`), following one follows its page, its notes are the
 * page's, and removing it archives the page with what it measured. New scans happen on the page
 * (`competitors.scan` answers 409 `moved_to_research`); old scans, their references and reports
 * still read, and cancelling one still works. Every write is audited. See `docs/research.md`.
 */
export function register(app: Hono<AppEnv>, deps: ModuleDeps): Hono<AppEnv> {
  const service = competitorsServiceFor(deps);
  const router = new Hono<AppEnv>();

  function actor(c: Context<AppEnv>): KbActor {
    const user = currentUser(c);
    return {
      kind: "user",
      id: user.id,
      userId: user.id,
      via: "ui",
      ip: clientIp(c, deps.config.trustProxy),
    };
  }

  router.get(routes["competitors.list"].path, async (c) => {
    currentUser(c);
    const items = await service.list(idParam(c, "workspaceId"));
    if (items === null) {
      throw notFound("Workspace not found.");
    }
    return c.json({ items }, 200);
  });

  router.post(routes["competitors.create"].path, async (c) => {
    const workspaceId = idParam(c, "workspaceId");
    const input = await readJson(c, CreateCompetitorRequestSchema);
    const created = await service.create(workspaceId, input, actor(c));
    return c.json(created, 201);
  });

  router.get(routes["competitors.get"].path, async (c) => {
    currentUser(c);
    const found = await service.get(idParam(c));
    if (found === null) {
      throw competitorNotFound();
    }
    return c.json(found, 200);
  });

  router.patch(routes["competitors.update"].path, async (c) => {
    const id = idParam(c);
    const input = await readJson(c, UpdateCompetitorRequestSchema);
    const updated = await service.update(id, input, actor(c));
    if (updated === null) {
      throw competitorNotFound();
    }
    return c.json(updated, 200);
  });

  router.delete(routes["competitors.delete"].path, async (c) => {
    const removed = await service.remove(idParam(c), actor(c));
    if (!removed) {
      throw competitorNotFound();
    }
    return c.body(null, 204);
  });

  router.get(routes["competitors.scans"].path, async (c) => {
    currentUser(c);
    const items = await service.listScans(idParam(c));
    if (items === null) {
      throw competitorNotFound();
    }
    return c.json({ items }, 200);
  });

  // Scans moved to Research (spec 12b): a competitor is scanned as its research page.
  router.post(routes["competitors.scan"].path, async (c) => {
    currentUser(c);
    const competitor = await service.get(idParam(c));
    if (competitor === null) {
      throw competitorNotFound();
    }
    throw conflict("Competitor scans moved to Research. Scan the competitor's research page.", {
      reason: "moved_to_research",
      researchPageId: competitor.researchPageId,
    });
  });

  router.get(routes["competitorScans.get"].path, async (c) => {
    currentUser(c);
    const scan = await service.getScan(idParam(c));
    if (scan === null) {
      throw scanNotFound();
    }
    return c.json(scan, 200);
  });

  router.post(routes["competitorScans.cancel"].path, async (c) => {
    const scan = await service.cancelScan(idParam(c), actor(c));
    if (scan === null) {
      throw scanNotFound();
    }
    return c.json(scan, 200);
  });

  app.route("/", router);
  return router;
}
