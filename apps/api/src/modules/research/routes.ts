import { PutWorkspaceNicheRequestSchema, routes } from "@loomcast/contracts";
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

  app.route("/", router);
  return router;
}
