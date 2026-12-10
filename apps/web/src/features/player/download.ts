import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { archiveDownloadPath, checkArchivedDownload } from "@/features/asset-archive/queries";
import { assetUrlQueryOptions } from "@/features/content-item/asset-url";
import { assetQueryOptions } from "@/features/content-item/queries";
import { errorMessage } from "@/lib/api";

function save(href: string, filename: string) {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

/** The sentence for an archived file that can't be downloaded, by the HEAD answer's status. */
export function archivedDownloadRefusal(status: number): { title: string; description: string } {
  if (status === 409) {
    return {
      title: "This video isn't available here",
      description:
        "Google Drive isn't connected, so this video can't be downloaded or restored right now.",
    };
  }
  if (status === 410) {
    return {
      title: "Couldn't start the download",
      description: "The file is no longer in Google Drive.",
    };
  }
  return {
    title: "Couldn't start the download",
    description: "Google Drive didn't respond. Try again in a minute.",
  };
}

/**
 * Saves an asset under `filename`: a ready asset through a presigned `attachment` link, an
 * archived one through the API, which streams it from Google Drive (after a `HEAD` checks the
 * file is reachable). Returns whether the download started; a failure is reported in a toast.
 */
export async function downloadAsset(
  queryClient: QueryClient,
  assetId: string,
  filename: string,
): Promise<boolean> {
  try {
    const detail = await queryClient.fetchQuery(assetQueryOptions(assetId)).catch(() => null);
    if (detail?.status === "archived") {
      const check = await checkArchivedDownload(assetId);
      if (!check.ok) {
        const refusal = archivedDownloadRefusal(check.status);
        toast.error(refusal.title, { description: refusal.description });
        if (check.status === 409)
          void queryClient.invalidateQueries({ queryKey: assetQueryOptions(assetId).queryKey });
        return false;
      }
      save(archiveDownloadPath(assetId), filename);
      toast("Download started", {
        description: "It comes from Google Drive, so it can take a moment.",
      });
      return true;
    }
    const link = await queryClient.fetchQuery(assetUrlQueryOptions(assetId, "attachment"));
    save(link.url, filename);
    return true;
  } catch (error) {
    toast.error("Couldn't start the download", { description: errorMessage(error) });
    return false;
  }
}
