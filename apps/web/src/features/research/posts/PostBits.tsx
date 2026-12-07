import type { ResearchPost } from "@loomcast/contracts";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { cn } from "@loomcast/ui/lib/cn";
import { FileTextIcon, ImageIcon, LayersIcon, VideoIcon } from "lucide-react";
import { useState } from "react";
import { extractState, formatOutlier, isBreakout } from "./format";

/**
 * A post's stored thumbnail (else its extracted cover frame) in a 4:5 box, never the video. Posts
 * without either show their kind's icon in the same box, so rows and cards keep one height.
 */
export function PostCover({
  post,
  className,
}: {
  post: Pick<ResearchPost, "coverUrl" | "kind"> & { thumbnailUrl?: string | null };
  className?: string;
}) {
  const src = post.thumbnailUrl ?? post.coverUrl;
  const [broken, setBroken] = useState<string | null>(null);
  const Icon =
    post.kind === "image"
      ? ImageIcon
      : post.kind === "carousel"
        ? LayersIcon
        : post.kind === "text"
          ? FileTextIcon
          : VideoIcon;
  return (
    <span
      data-slot="post-cover"
      className={cn(
        "relative flex aspect-[4/5] shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground",
        className,
      )}
    >
      {src && broken !== src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
          onError={() => setBroken(src)}
        />
      ) : (
        <Icon aria-hidden="true" className="size-4" />
      )}
    </span>
  );
}

/** What the extraction of a post stands at, as a dot and a word. */
export function ExtractPill({
  post,
  className,
}: {
  post: Pick<ResearchPost, "extractStatus" | "extractError" | "availability">;
  className?: string;
}) {
  const { label, tone } = extractState(post);
  return (
    <span
      data-slot="extract-pill"
      data-tone={tone}
      className={cn(
        "inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm text-text-2",
        className,
      )}
    >
      <StatusDot tone={tone} />
      {label}
    </span>
  );
}

/** `47×`, stressed when the post is a breakout. */
export function OutlierBadge({
  post,
  className,
}: {
  post: Pick<ResearchPost, "outlierScore">;
  className?: string;
}) {
  const breakout = isBreakout(post);
  return (
    <span
      data-breakout={breakout ? "" : undefined}
      className={cn(
        "inline-flex h-5 items-center rounded-sm px-1.5 font-medium text-2xs tnum",
        breakout ? "bg-primary/15 text-primary" : "bg-secondary text-text-2",
        className,
      )}
    >
      {formatOutlier(post.outlierScore)}
    </span>
  );
}
