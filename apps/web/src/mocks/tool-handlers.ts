import { routes, type ToolCatalog } from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { MockDb } from "./db";
import { MOCK_TOOL_CATALOG, mockToolCatalogResponse } from "./tools";

// `GET /api/tools` for the Tools pages, answered from the fixtures in `./tools`.

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

export function createToolHandlers(db: MockDb) {
  return [
    http.get(path("tools.catalog"), ({ request }) => {
      if (!db.signedIn) {
        return HttpResponse.json(
          { error: { code: "unauthorized", message: "Sign in to continue." } },
          { status: 401 },
        );
      }
      const workspaceId = new URL(request.url).searchParams.get("workspaceId");
      const catalog: ToolCatalog | null =
        db.toolCatalog === undefined ? MOCK_TOOL_CATALOG : db.toolCatalog;
      return HttpResponse.json(
        mockToolCatalogResponse(catalog, workspaceId === null ? { usage: null } : {}),
      );
    }),
  ];
}
