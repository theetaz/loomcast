import type { ItemPreview, PostFormat } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { FilmIcon } from "lucide-react";
import { useRef } from "react";
import { FORMAT_ICONS } from "@/features/post-formats/FormatBadge";
import { usePreviewMedia } from "./preview-media";

/**
 * An item's preview: its poster, first photo, or the opening frame of its video (see
 * `ContentItem.preview`), from a presigned URL that is refreshed before it expires. It is 9:16
 * unless `className` sets another aspect ratio, and the picture covers the box. Without a preview,
 * or while it loads, a quiet placeholder keeps the shape: the format's icon, or a film for a reel.
 * The picture is decorative: the row or card around it names the video.
 */
export function Poster({
  preview,
  format,
  className,
}: {
  preview: ItemPreview | null;
  format?: PostFormat;
  className?: string;
}) {
  const Placeholder = format && format !== "reel" ? FORMAT_ICONS[format] : FilmIcon;
  const ref = useRef<HTMLSpanElement>(null);
  const { media } = usePreviewMedia(preview, ref);

  return (
    <span
      ref={ref}
      data-slot="poster"
      className={cn(
        "relative flex aspect-reel shrink-0 items-center justify-center overflow-hidden rounded-sm bg-muted ring-1 ring-border",
        className,
      )}
    >
      {media ?? <Placeholder aria-hidden="true" className="size-3.5 text-muted-foreground" />}
    </span>
  );
}
