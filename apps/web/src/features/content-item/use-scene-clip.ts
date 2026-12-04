import type { ContentItem, ContentVersion } from "@loomcast/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";
import {
  ClipCancelledError,
  ClipTooLargeError,
  ClipUnsupportedError,
  clipFilename,
  clipsSupported,
  exportClip,
  fetchForClip,
} from "@/features/player/clip";
import type { Scene } from "@/features/player/scenes";
import { errorMessage } from "@/lib/api";
import { assetUrlQueryOptions } from "./asset-url";
import { formatClock } from "./timing";

/** One clip at a time across the page. */
let running = false;

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Give the download a moment to start before the address goes.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const percent = (fraction: number) => `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;

/**
 * "Download clip" for a scene: fetches the render (once per video), cuts the scene in the browser
 * and saves it, with a toast that follows the progress and can cancel. A browser that can't cut
 * is told so, with the scene's times to copy.
 */
export function useSceneClip(
  item: Pick<ContentItem, "title">,
  version: Pick<ContentVersion, "versionNo" | "renderAssetId">,
): (scene: Scene) => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(
    async (scene: Scene) => {
      const renderId = version.renderAssetId;
      if (!renderId) return;
      if (running) {
        toast.error("A clip is already being cut.", {
          description: "Wait for it to finish, or cancel it.",
        });
        return;
      }
      running = true;
      const number = scene.index + 1;
      const span = `${formatClock(scene.startMs)}–${formatClock(scene.endMs)}`;
      const controller = new AbortController();
      const cancel = { label: "Cancel", onClick: () => controller.abort() };
      const id = toast.loading(`Cutting scene ${number}…`, { action: cancel });
      const show = (text: string) => toast.loading(text, { id, action: cancel });
      try {
        // Don't download a file this browser can't cut.
        if (!clipsSupported()) throw new ClipUnsupportedError();
        const link = await queryClient.fetchQuery(assetUrlQueryOptions(renderId));
        const blob = await fetchForClip(renderId, link.url, {
          signal: controller.signal,
          onProgress: (fraction) => show(`Downloading ${percent(fraction)}`),
        });
        const clip = await exportClip({
          blob,
          startMs: scene.startMs,
          endMs: scene.endMs,
          signal: controller.signal,
          onProgress: (fraction) => show(`Cutting ${percent(fraction)}`),
        });
        save(
          clip.blob,
          clipFilename(item.title, version.versionNo, scene.index, clip.startMs, clip.endMs),
        );
        const widened = clip.startMs < scene.startMs - 50;
        toast.success("Clip saved", {
          id,
          action: undefined,
          description: widened
            ? `It starts at ${formatClock(clip.startMs)}, the nearest keyframe.`
            : `Scene ${number}, ${span}`,
        });
      } catch (error) {
        if (error instanceof ClipCancelledError || controller.signal.aborted) {
          toast.info("Clip cancelled", { id, action: undefined });
        } else if (error instanceof ClipUnsupportedError) {
          toast.error(
            `This browser can't cut clips. Download the full video; the scene is ${span}.`,
            {
              id,
              action: {
                label: "Copy times",
                onClick: () => void navigator.clipboard?.writeText(span).catch(() => {}),
              },
            },
          );
        } else if (error instanceof ClipTooLargeError) {
          toast.error(error.message, { id, action: undefined });
        } else {
          toast.error("Couldn't cut the clip", {
            id,
            action: undefined,
            description: errorMessage(error, "Try again in a moment."),
          });
        }
      } finally {
        running = false;
      }
    },
    [item.title, queryClient, version.renderAssetId, version.versionNo],
  );
}
