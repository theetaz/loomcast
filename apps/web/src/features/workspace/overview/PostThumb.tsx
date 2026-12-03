import type { ItemPreview, PostFormat } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { type ReactNode, useRef } from "react";
import { FORMAT_ICONS } from "@/features/post-formats/FormatBadge";
import { usePreviewMedia } from "@/features/review-queue/preview-media";

/**
 * The picture of a post: its item's preview (the poster, first photo or the opening frame of its
 * video). Decorative; the tile names the post. Shapes stay fixed while it loads, so nothing moves.
 */
export function PostThumb({
  preview,
  format,
  className,
  label,
}: {
  preview: ItemPreview | null;
  format: PostFormat;
  className?: string;
  /** A caption along the bottom edge, over a shade when there is a picture. */
  label?: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const { media } = usePreviewMedia(preview, ref);
  const show = media !== null;
  const Icon = FORMAT_ICONS[format];

  return (
    <span
      ref={ref}
      className={cn(
        "relative flex aspect-9/16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary ring-1 ring-border ring-inset",
        className,
      )}
    >
      {media ?? <Icon aria-hidden="true" className="size-5 text-muted-foreground" />}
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
