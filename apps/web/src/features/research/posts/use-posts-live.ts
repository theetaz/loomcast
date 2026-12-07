import type { ResearchPostDetail } from "@loomcast/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useLiveEvent, useLiveReconnect } from "@/lib/live";
import { researchPostKeys, storePost } from "./queries";

/**
 * Keeps the posts list and the post page current with `research.*` events from any writer: an
 * extraction queued elsewhere, the studio Mac's progress, the intel it stored.
 */
export function usePostsLive() {
  const queryClient = useQueryClient();
  useLiveEvent("research.post.updated", ({ payload: { post } }) => storePost(queryClient, post));
  useLiveEvent("research.task.updated", ({ payload: { task } }) => {
    if (task.kind !== "extract" || task.postId === null) return;
    queryClient.setQueryData<ResearchPostDetail>(researchPostKeys.detail(task.postId), (detail) => {
      if (!detail) return detail;
      // Only the newest extraction is shown; an older task's late event changes nothing.
      if (detail.task && detail.task.id !== task.id && detail.task.createdAt > task.createdAt) {
        return detail;
      }
      return { ...detail, task };
    });
  });
  // A listing or a numbers refresh changed many posts at once: the numbered pages are read again.
  useLiveEvent("research.event.created", ({ payload: { event } }) => {
    if (event.kind !== "listing_done" && event.kind !== "breakout_detected") return;
    void queryClient.invalidateQueries({ queryKey: researchPostKeys.pages(event.workspaceId) });
  });
  // The intel carries no row: the post is read again.
  useLiveEvent("research.intel.changed", ({ payload: { videoId } }) => {
    void queryClient.invalidateQueries({ queryKey: researchPostKeys.detail(videoId) });
  });
  // Events may have been missed while the stream was down.
  useLiveReconnect(() => void queryClient.invalidateQueries({ queryKey: researchPostKeys.all }));
}
