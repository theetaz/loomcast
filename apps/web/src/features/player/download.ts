import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { assetUrlQueryOptions } from "@/features/content-item/asset-url";
import { errorMessage } from "@/lib/api";

/**
 * Saves an asset under `filename` through a presigned `attachment` link. Returns whether the
 * download started; a failure is reported in a toast.
 */
export async function downloadAsset(
  queryClient: QueryClient,
  assetId: string,
  filename: string,
): Promise<boolean> {
  try {
    const link = await queryClient.fetchQuery(assetUrlQueryOptions(assetId, "attachment"));
    const anchor = document.createElement("a");
    anchor.href = link.url;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } catch (error) {
    toast.error("Couldn't start the download", { description: errorMessage(error) });
    return false;
  }
}
