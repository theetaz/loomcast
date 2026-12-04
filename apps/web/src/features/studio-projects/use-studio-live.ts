import { useQueryClient } from "@tanstack/react-query";
import { useLiveEvent, useLiveReconnect } from "@/lib/live";
import { patchProjectPages, runOnCards, studioKeys } from "./queries";

/**
 * Keeps the studio caches current with `studio.*` events from any writer: the web app, Chat, MCP
 * clients and the studio agent. Mounted by the projects list and the project page.
 */
export function useStudioLive() {
  const queryClient = useQueryClient();
  useLiveEvent("studio.project.updated", ({ payload: { project } }) =>
    patchProjectPages(queryClient, project.workspaceId, project.id, () => project),
  );
  useLiveEvent("studio.run.updated", ({ payload: { run } }) => runOnCards(queryClient, run));
  // Events may have been missed while the stream was down.
  useLiveReconnect(() => void queryClient.invalidateQueries({ queryKey: studioKeys.all }));
}
