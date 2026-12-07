import { isActiveStudioRunStatus } from "@loomcast/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useLiveEvent, useLiveReconnect } from "@/lib/live";
import { runOnCards, storeProject, storeReview, storeRun, studioKeys } from "./queries";

/**
 * Keeps the studio caches current with `studio.*` events from any writer: the web app, Chat, MCP
 * clients and the studio agent. Mounted by the projects list and the project page.
 */
export function useStudioLive() {
  const queryClient = useQueryClient();
  useLiveEvent("studio.project.updated", ({ payload: { project } }) =>
    storeProject(queryClient, project),
  );
  useLiveEvent("studio.run.updated", ({ payload: { run } }) => {
    runOnCards(queryClient, run);
    storeRun(queryClient, run);
    // A run that ended brought outputs and facts: read the project and the run again.
    if (!isActiveStudioRunStatus(run.status)) {
      void queryClient.invalidateQueries({ queryKey: studioKeys.detail(run.studioProjectId) });
      void queryClient.invalidateQueries({ queryKey: studioKeys.run(run.id) });
    }
  });
  // The "changed" events carry ids only: the project is read again.
  const refetch = ({ payload }: { payload: { studioProjectId: string } }) =>
    void queryClient.invalidateQueries({ queryKey: studioKeys.detail(payload.studioProjectId) });
  useLiveEvent("studio.source.changed", refetch);
  useLiveEvent("studio.note.changed", refetch);
  useLiveEvent("studio.comment.changed", refetch);
  useLiveEvent("studio.artifact.changed", (event) => {
    refetch(event);
    void queryClient.invalidateQueries({ queryKey: studioKeys.artifact(event.payload.artifactId) });
  });
  // A review asked for or decided: shown at once, and the project read again for its stages.
  useLiveEvent("studio.review.updated", ({ payload: { review } }) => {
    storeReview(queryClient, review);
    void queryClient.invalidateQueries({ queryKey: studioKeys.detail(review.studioProjectId) });
  });
  // Events may have been missed while the stream was down.
  useLiveReconnect(() => void queryClient.invalidateQueries({ queryKey: studioKeys.all }));
}
