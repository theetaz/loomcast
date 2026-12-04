import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const toolKeys = {
  all: ["tools"] as const,
  catalog: (workspaceId: string | null) => ["tools", "catalog", workspaceId ?? "all"] as const,
};

/** The published tools catalogue; with a workspace, each command also says how it was used there. */
export function toolCatalogQueryOptions(workspaceId: string | null) {
  return queryOptions({
    queryKey: toolKeys.catalog(workspaceId),
    queryFn: ({ signal }) =>
      api.request("tools.catalog", { query: workspaceId ? { workspaceId } : {}, signal }),
    select: (response) => response.catalog,
    staleTime: 60_000,
  });
}
