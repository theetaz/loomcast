import type { ResearchPost } from "@loomcast/contracts";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { ImageOffIcon } from "lucide-react";
import { formatCount, formatOutlier } from "../format";
import { researchPostPath } from "../links";
import { BREAKOUTS_SHOWN, researchBreakoutsQueryOptions } from "../queries";
import { HrefLink } from "../shell/HrefLink";
import { formatKeyLabel, formatLength, formatPostDay, POST_KIND_LABELS } from "./post-words";

/** The cover grid: two columns on phones, three on tablets, six from `lg`. */
export const COVER_GRID = "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6";

/** The words a cover shows: its hook, or the caption's start. */
export function hookWords(post: Pick<ResearchPost, "hook" | "caption">): string {
  return (post.hook ?? post.caption ?? "").trim();
}

/**
 * "Breakouts": the page's posts at 3× its median or more, best first, as 4:5 crops of the cover
 * frame we keep (never the video), with the outlier, views, date, hook words and format. A post
 * without a kept cover shows a quiet stand-in of the same size. Each opens the post.
 */
export function Breakouts({
  workspaceId,
  workspaceSlug,
  pageId,
}: {
  workspaceId: string;
  workspaceSlug: string;
  pageId: string;
}) {
  const breakouts = useQuery(researchBreakoutsQueryOptions(workspaceId, pageId));
  return (
    <SectionCard title="Breakouts" note="3× the page's median or more · covers are our own frames">
      {breakouts.data === undefined ? (
        <div aria-hidden="true" className={COVER_GRID}>
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="flex flex-col gap-1.5">
              <Skeleton className="aspect-[4/5] w-full" />
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      ) : breakouts.data.items.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {breakouts.isError
            ? "Couldn't load the breakouts."
            : "No breakouts among the posts we hold yet."}
        </p>
      ) : (
        <ul aria-label="Breakouts" className={COVER_GRID}>
          {breakouts.data.items.slice(0, BREAKOUTS_SHOWN).map((post) => (
            <li key={post.id}>
              <BreakoutCover post={post} workspaceSlug={workspaceSlug} />
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function BreakoutCover({ post, workspaceSlug }: { post: ResearchPost; workspaceSlug: string }) {
  const words = hookWords(post);
  const length = formatLength(post.durationS);
  const format = post.format
    ? formatKeyLabel(post.format)
    : post.kind
      ? POST_KIND_LABELS[post.kind]
      : null;
  const day = formatPostDay(post);
  return (
    <HrefLink
      href={researchPostPath(workspaceSlug, post.id)}
      aria-label={`${formatOutlier(post.outlierScore)} breakout: ${words || "post"}`}
      className="group flex flex-col gap-1.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="relative block aspect-[4/5] w-full overflow-hidden rounded-lg bg-muted">
        {post.coverUrl ? (
          <img
            src={post.coverUrl}
            alt=""
            loading="lazy"
            className="absolute inset-0 size-full object-cover"
          />
        ) : (
          <span
            data-slot="no-cover"
            className="absolute inset-0 flex items-center justify-center text-muted-foreground"
          >
            <ImageOffIcon aria-hidden="true" className="size-5" />
          </span>
        )}
        <span className="absolute top-1.5 left-1.5 rounded-sm bg-scrim px-1.5 py-0.5 font-medium text-media-foreground text-xs tabular-nums">
          {formatOutlier(post.outlierScore)}
        </span>
        {length ? (
          <span className="absolute top-1.5 right-1.5 rounded-sm bg-scrim px-1.5 py-0.5 text-media-foreground text-xs tabular-nums">
            {length}
          </span>
        ) : null}
        {words ? (
          <span className="absolute inset-x-0 bottom-0 line-clamp-2 bg-gradient-to-t from-scrim to-transparent px-2 pt-6 pb-1.5 text-media-foreground text-xs">
            {words}
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs tabular-nums">
        <span className="truncate">
          {[post.views === null ? null : formatCount(post.views), day].filter(Boolean).join(" · ")}
        </span>
        {format ? (
          <span className="ml-auto shrink-0 rounded-sm bg-secondary px-1.5 text-text-2">
            {format}
          </span>
        ) : null}
      </span>
    </HrefLink>
  );
}
