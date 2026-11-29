import type { PostFormat } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useAssetUrl } from "@/features/content-item/asset-url";
import { contentItemQueryOptions } from "@/features/library/queries";
import { FORMAT_ICONS } from "@/features/post-formats/FormatBadge";

/**
 * The picture of a post: the render's poster, else the first photo of a composed post (read from
 * the item, which the calendar does not carry). Decorative; the tile names the post. Shapes stay
 * fixed while it loads, so nothing moves.
 */
export function PostThumb({
  itemId,
  posterAssetId,
  format,
  className,
  label,
}: {
  itemId: string;
  posterAssetId: string | null;
  format: PostFormat;
  className?: string;
  /** A caption along the bottom edge, over a shade when there is a picture. */
  label?: ReactNode;
}) {
  const detail = useQuery({ ...contentItemQueryOptions(itemId), enabled: posterAssetId === null });
  const firstPhoto = detail.data?.currentVersion.media.find((entry) => entry.type === "image");
  const assetId = posterAssetId ?? firstPhoto?.assetId ?? null;
  const url = useAssetUrl(assetId);
  const [failed, setFailed] = useState<string | null>(null);
  const src = url.data?.url;
  const show = src !== undefined && failed !== src;
  const Icon = FORMAT_ICONS[format];

  return (
    <span
      className={cn(
        "relative flex aspect-9/16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary ring-1 ring-border ring-inset",
        className,
      )}
    >
      {show ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(src)}
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
      )}
      {label ? (
        <span
          className={cn(
            "absolute inset-x-0 bottom-0 flex items-center px-2 pt-8 pb-2 font-medium text-2xs",
            show
              ? "bg-linear-to-t from-media/80 to-transparent text-media-foreground"
              : "text-muted-foreground",
          )}
        >
          {label}
        </span>
      ) : null}
    </span>
  );
}
