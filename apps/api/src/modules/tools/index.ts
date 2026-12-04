import { routes, ToolCatalogQuerySchema } from "@loomcast/contracts";
import { Hono } from "hono";
import type { ModuleDeps } from "../../deps";
import { notFound, validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";
import type { AppEnv } from "../../types";
import { currentUser } from "../auth/guards";
import { serviceFor, workspaceExists } from "../content/support";
import { createToolCatalogService, type ToolCatalogService } from "./service";

export {
  createToolCatalogService,
  matchToolName,
  type PublishToolCatalogResult,
  type ToolCatalogActor,
  type ToolCatalogService,
  type ToolCatalogState,
  toolCatalogChecksum,
  toolUsage,
} from "./service";

/** The app's tool catalogue service (one per deps object), for the REST route and MCP tools. */
export function toolCatalogServiceFor(deps: Pick<ModuleDeps, "db" | "bus">): ToolCatalogService {
  return serviceFor(deps, "toolCatalog", () => createToolCatalogService(deps));
}

/**
 * The tools catalogue: every command production uses, published from Content Machine through MCP
 * (`tool.publish_catalog`, run by `cm tools sync --yes`). The web app only reads it.
 */
export function register(app: Hono<AppEnv>, deps: ModuleDeps): Hono<AppEnv> {
  const tools = toolCatalogServiceFor(deps);
  const router = new Hono<AppEnv>();

  router.get(routes["tools.catalog"].path, async (c) => {
    currentUser(c);
    const query = ToolCatalogQuerySchema.safeParse(c.req.query());
    if (!query.success) {
      throw validationFailed(issueDetails(query.error));
    }
    const { workspaceId } = query.data;
    if (workspaceId !== undefined && !(await workspaceExists(deps.db, workspaceId))) {
      throw notFound("Workspace not found.");
    }
    return c.json(await tools.catalog(workspaceId), 200);
  });

  app.route("/", router);
  return router;
}
