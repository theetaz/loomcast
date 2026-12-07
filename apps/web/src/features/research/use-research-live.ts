import {
  isActiveResearchScanStatus,
  isActiveStudioRunStatus,
  type ResearchScanDetail,
  type ResearchUsage,
} from "@loomcast/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useLiveEvent, useLiveReconnect } from "@/lib/live";
import { ideasKeys } from "./ideas/queries";
import { cachePage, researchKeys } from "./queries";

/**
 * Keeps the research caches current with `research.*` events from any writer: the web app, the
 * studio agent's listings and extractions, MCP clients and the scheduler. Mounted by every
 * Research tab and the page profile.
 */
export function useResearchLive(workspaceId: string) {
  const queryClient = useQueryClient();
  const mine = (id: string) => id === workspaceId;

  useLiveEvent("research.page.updated", ({ payload: { page } }) => {
    if (!mine(page.workspaceId)) return;
    cachePage(queryClient, page);
    void queryClient.invalidateQueries({ queryKey: researchKeys.landscape(workspaceId) });
    // A scan that ended changed the numbers, the history and the posts.
    if (!page.activeScan) {
      void queryClient.invalidateQueries({ queryKey: researchKeys.page(page.id) });
    }
  });

  useLiveEvent("research.scan.updated", ({ payload: { scan } }) => {
    if (!mine(scan.workspaceId)) return;
    queryClient.setQueryData<ResearchScanDetail>(researchKeys.scan(scan.id), (detail) =>
      detail ? { ...detail, scan } : detail,
    );
    if (!isActiveResearchScanStatus(scan.status)) {
      void queryClient.invalidateQueries({ queryKey: researchKeys.page(scan.pageId) });
      void queryClient.invalidateQueries({ queryKey: researchKeys.posts(workspaceId) });
    }
  });

  useLiveEvent("research.task.updated", ({ payload: { task } }) => {
    if (!mine(task.workspaceId)) return;
    void queryClient.invalidateQueries({ queryKey: researchKeys.tasks(workspaceId) });
    if (task.scanId) {
      void queryClient.invalidateQueries({ queryKey: researchKeys.scan(task.scanId) });
    }
    if (!isActiveStudioRunStatus(task.status)) {
      void queryClient.invalidateQueries({ queryKey: researchKeys.posts(workspaceId) });
    }
  });

  useLiveEvent("research.post.updated", () => {
    void queryClient.invalidateQueries({ queryKey: researchKeys.posts(workspaceId) });
  });

  useLiveEvent("research.intel.changed", ({ payload }) => {
    if (!mine(payload.workspaceId)) return;
    void queryClient.invalidateQueries({ queryKey: researchKeys.posts(workspaceId) });
  });

  useLiveEvent("research.usage.changed", ({ payload }) => {
    if (!mine(payload.workspaceId)) return;
    queryClient.setQueryData<ResearchUsage>(researchKeys.usage(workspaceId), payload.usage);
  });

  useLiveEvent("research.ideas.updated", ({ payload }) => {
    if (!mine(payload.workspaceId)) return;
    void queryClient.invalidateQueries({ queryKey: ideasKeys.all(workspaceId) });
  });

  // Events may have been missed while the stream was down.
  useLiveReconnect(() => void queryClient.invalidateQueries({ queryKey: researchKeys.all }));
}
