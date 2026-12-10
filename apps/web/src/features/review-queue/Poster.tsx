import type { ItemPreview, PostFormat } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { FilmIcon } from "lucide-react";
import { useRef } from "react";
import { ArchiveMark, type ArchiveState } from "@/features/asset-archive/ArchiveMark";
import { FORMAT_ICONS } from "@/features/post-formats/FormatBadge";
import { type PreviewFit, usePreviewMedia } from "./preview-media";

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
  fit = "cover",
  iconClassName,
  archive,
  compactMark = false,
}: {
  preview: ItemPreview | null;
  format?: PostFormat;
  className?: string;
  /** Crop the picture to the box (default), or show it whole inside it. */
  fit?: PreviewFit;
  /** Classes for the placeholder icon, such as a larger size in a big box. */
  iconClassName?: string;
  /** The archive mark; defaults to the preview's. */
  archive?: ArchiveState | null;
  /** The 12 px mark, for posters narrower than 28 px. */
  compactMark?: boolean;
}) {
  const mark = archive === undefined ? (preview?.archive ?? null) : archive;
  const Placeholder = format && format !== "reel" ? FORMAT_ICONS[format] : FilmIcon;
  const ref = useRef<HTMLSpanElement>(null);
  const { media } = usePreviewMedia(preview, ref, fit);

  return (
    <span
      ref={ref}
      data-slot="poster"
      className={cn(
        "relative flex aspect-reel shrink-0 items-center justify-center overflow-hidden rounded-sm bg-muted ring-1 ring-border",
        className,
      )}
    >
      {media ?? (
        <Placeholder
          aria-hidden="true"
          className={cn("size-3.5 text-muted-foreground", iconClassName)}
        />
      )}
      {mark ? <ArchiveMark state={mark} small={compactMark} /> : null}
    </span>
  );
}
