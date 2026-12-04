import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { FilmIcon } from "lucide-react";
import { useState } from "react";
import { assetUrlQueryOptions } from "@/features/content-item/asset-url";
import { assetQueryOptions } from "@/features/content-item/queries";

/**
 * A progress card's preview: a poster image, or a still from the start of a video. The asset is
 * read first, so a video is shown as one paused frame (`#t=` and `preload="metadata"` fetch only
 * what that frame needs) instead of first failing as an image. Without a preview, or until it
 * loads, a quiet film placeholder keeps the card's 9:16 shape, like the library's posters.
 */
export function ProgressPreview({
  assetId,
  title,
  className,
}: {
  assetId: string | null;
  title: string;
  className?: string;
}) {
  const asset = useQuery({ ...assetQueryOptions(assetId ?? ""), enabled: assetId !== null });
  const url = useQuery({ ...assetUrlQueryOptions(assetId ?? ""), enabled: assetId !== null });
  const [failed, setFailed] = useState<string | null>(null);
  const src = url.data?.url;
  const mime = asset.data?.mime;
  const ready = src !== undefined && mime !== undefined && failed !== src;
  const media = "absolute inset-0 size-full object-cover";

  return (
    <span
      data-slot="progress-preview"
      className={cn(
        "relative flex aspect-9/16 w-full items-center justify-center overflow-hidden rounded-sm bg-muted ring-1 ring-border ring-inset",
        className,
      )}
    >
      {ready && mime.startsWith("video/") ? (
        <video
          src={`${src}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          aria-label={`Preview of ${title}`}
          onError={() => setFailed(src)}
          className={media}
        />
      ) : ready && mime.startsWith("image/") ? (
        <img
          src={src}
          alt={`Preview of ${title}`}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(src)}
          className={media}
        />
      ) : (
        <FilmIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      )}
    </span>
  );
}
