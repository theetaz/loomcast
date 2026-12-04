import type { QueryClient } from "@tanstack/react-query";
import type { ParsedLocation } from "@tanstack/react-router";
import { redirect } from "@tanstack/react-router";
import { pickHomeWorkspace, readLastScope } from "@/features/workspace/home";
import { workspacesQueryOptions } from "@/features/workspaces/queries";

// Loaded with the route definitions: the app-wide catalogue addresses redirect with it.

/**
 * Sends an app-wide catalogue address (`/skills`, `/skills/<name>`) to the same page in the
 * workspace the app works in, keeping its search and hash: `path` under `/w/<slug>`. On "All
 * workspaces", or without an active workspace, it returns and the page renders in place.
 */
export async function redirectCatalogueIntoWorkspace(
  queryClient: QueryClient,
  location: Pick<ParsedLocation, "searchStr" | "hash">,
  path: string,
): Promise<void> {
  if (readLastScope() === "all") return;
  const list = await queryClient.ensureQueryData(workspacesQueryOptions());
  const chosen = pickHomeWorkspace(list.items);
  if (!chosen) return;
  const hash = location.hash ? `#${location.hash}` : "";
  throw redirect({ href: `/w/${chosen.slug}${path}${location.searchStr}${hash}`, replace: true });
}

/** Where the old Skills & tools tab goes: Tools for a `#tool-…` link, else Skills. */
export function oldSkillsTarget(workspace: string, hash: string): string {
  return hash.startsWith("tool-")
    ? `/w/${workspace}/studio/tools#${hash}`
    : `/w/${workspace}/studio/skills`;
}
