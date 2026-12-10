import type { ItemPreview } from "@loomcast/contracts";
import { type ReactNode, type RefObject, useState } from "react";
import { useAssetUrl } from "@/features/content-item/asset-url";
import { useInView } from "@/lib/use-in-view";

/** Where a video preview starts, so browsers paint a frame rather than a black first one. */
const VIDEO_FRAME = "#t=0.1";

const MEDIA_CLASS = "pointer-events-none absolute inset-0 size-full";

/** How a picture fills its box: cropped to cover it, or whole inside it. */
export type PreviewFit = "cover" | "contain";

/**
 * The picture of an item's preview, for a box that `ref` points at: an image, or the opening
 * frame of a video. A video's link is asked for only once the box comes near the viewport, and
 * only its metadata and first frame are loaded. `media` is null until there is something to show,
 * or when it failed to load; the caller shows a placeholder then. Decorative: the row around it
 * names the item.
 */
export function usePreviewMedia(
  preview: ItemPreview | null,
  ref: RefObject<Element | null>,
  fit: PreviewFit = "cover",
): { media: ReactNode } {
  const mediaClass = `${MEDIA_CLASS} ${fit === "contain" ? "object-contain" : "object-cover"}`;
  const isVideo = preview?.type === "video";
  // An archived or discarded video has no URL to ask for: its link would only answer 409.
  const gone = isVideo && (preview?.archive ?? null) !== null;
  const near = useInView(ref, isVideo && !gone);
  const url = useAssetUrl(preview && !gone && (!isVideo || near) ? preview.assetId : null);
  const [failed, setFailed] = useState<string | null>(null);
  const src = url.data?.url;

  if (!preview || src === undefined || failed === src) {
    return { media: null };
  }
  const onError = () => setFailed(src);
  return {
    media: isVideo ? (
      <video
        src={`${src}${VIDEO_FRAME}`}
        muted
        playsInline
        preload="metadata"
        disablePictureInPicture
        tabIndex={-1}
        aria-hidden="true"
        onError={onError}
        className={mediaClass}
      />
    ) : (
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        onError={onError}
        className={mediaClass}
      />
    ),
  };
}
