import type { AssetDetail } from "@loomcast/contracts";
import { buildPath, routes } from "@loomcast/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { itemKeys } from "@/features/content-item/queries";
import { api } from "@/lib/api";

/** While a restore is queued or running, the asset is read again this often (the live fallback). */
export const RESTORE_POLL_MS = 5_000;

/** Where an archived file downloads from: the API streams it from Google Drive. */
export function archiveDownloadPath(assetId: string): string {
  return buildPath(routes["assets.download"].path, { id: assetId });
}

/** Whether a restore is waiting or running. */
export function restoring(asset: AssetDetail | undefined): boolean {
  const state = asset?.archive?.restore?.state;
  return state === "queued" || state === "running";
}

export function useRestoreAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (assetId: string) => api.request("assets.restore", { params: { id: assetId } }),
    onSuccess: (asset: AssetDetail) => queryClient.setQueryData(itemKeys.asset(asset.id), asset),
  });
}

export function useDiscardAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ assetId, deleteFromDrive }: { assetId: string; deleteFromDrive: boolean }) =>
      api.request("assets.discard", {
        params: { id: assetId },
        body: { deleteFromDrive, ...(deleteFromDrive ? { confirm: "DELETE" } : {}) },
      }),
    onSuccess: (asset: AssetDetail) => {
      queryClient.setQueryData(itemKeys.asset(asset.id), asset);
      void queryClient.invalidateQueries({ queryKey: ["archive"] });
    },
  });
}

export function useDiscardItemMedia() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, deleteFromDrive }: { itemId: string; deleteFromDrive: boolean }) =>
      api.request("content.discardMedia", {
        params: { id: itemId },
        body: { deleteFromDrive, ...(deleteFromDrive ? { confirm: "DELETE" } : {}) },
      }),
    onSuccess: ({ items }) => {
      for (const asset of items) queryClient.setQueryData(itemKeys.asset(asset.id), asset);
      void queryClient.invalidateQueries({ queryKey: ["archive"] });
    },
  });
}

/**
 * Checks an archived file is reachable before a download starts: `HEAD` on the download route
 * answers with its size, or the error the API gives (409 `archive_unavailable`, 410 gone).
 */
export async function checkArchivedDownload(
  assetId: string,
): Promise<{ ok: true } | { ok: false; status: number }> {
  try {
    const response = await fetch(archiveDownloadPath(assetId), {
      method: "HEAD",
      credentials: "same-origin",
    });
    return response.ok ? { ok: true } : { ok: false, status: response.status };
  } catch {
    return { ok: false, status: 0 };
  }
}
