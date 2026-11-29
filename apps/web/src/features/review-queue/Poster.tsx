import type { PostFormat } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { FilmIcon } from "lucide-react";
import { useState } from "react";
import { FORMAT_ICONS } from "@/features/post-formats/FormatBadge";
import { assetUrlQueryOptions } from "./queries";

/**
 * A video's poster, from a presigned URL that is refreshed before it expires. It is 9:16 unless
 * `className` sets another aspect ratio, and the image covers the box. Without a poster, or while
 * it loads, a quiet placeholder keeps the shape; a composed post (which has no poster) shows its
 * format's icon there. The image is decorative: the row or card around it names the video.
 */
export function Poster({
  assetId,
  format,
  className,
}: {
  assetId: string | null;
  format?: PostFormat;
  className?: string;
}) {
  const Placeholder = format && format !== "reel" ? FORMAT_ICONS[format] : FilmIcon;
  const url = useQuery({ ...assetUrlQueryOptions(assetId ?? ""), enabled: assetId !== null });
  const [failed, setFailed] = useState<string | null>(null);
  const src = url.data?.url;
  const show = src !== undefined && failed !== src;

  return (
    <span
      data-slot="poster"
      className={cn(
        "relative flex aspect-reel shrink-0 items-center justify-center overflow-hidden rounded-sm bg-muted ring-1 ring-border",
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
        <Placeholder aria-hidden="true" className="size-3.5 text-muted-foreground" />
      )}
    </span>
  );
}
