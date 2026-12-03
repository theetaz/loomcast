import { PortfolioQuerySchema, routes } from "@loomcast/contracts";
import { Hono } from "hono";
import type { ModuleDeps } from "../../deps";
import { validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";
import type { AppEnv } from "../../types";
import { currentUser } from "../auth/guards";
import { createWorkspacesService } from "../workspaces";
import { createPortfolioService } from "./service";

export { type WorkspaceFacts, workspaceHealth } from "./health";
export { bucketsOf, calendarDaysBetween, createPortfolioService, localDay } from "./service";

/**
 * The portfolio: every workspace, archived ones included, with what it published in the range,
 * how far ahead it is scheduled, its pipeline, its health and its tasks. Everyone signed in sees
 * every workspace, as with `workspaces.list`.
 */
export function register(app: Hono<AppEnv>, deps: ModuleDeps): Hono<AppEnv> {
  const service = createPortfolioService(deps.db);
  const workspaces = createWorkspacesService(deps);
  const router = new Hono<AppEnv>();

  router.get(routes["portfolio.get"].path, async (c) => {
    currentUser(c);
    const query = PortfolioQuerySchema.safeParse(c.req.query());
    if (!query.success) {
      throw validationFailed(issueDetails(query.error));
    }
    const list = await workspaces.list();
    c.header("Cache-Control", "no-store");
    return c.json(await service.get(query.data, list), 200);
  });

  app.route("/", router);
  return router;
}
