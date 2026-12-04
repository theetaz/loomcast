import { Skeleton } from "@loomcast/ui/components/skeleton";
import { ReviewCard } from "./ReviewCard";
import type { ReviewViewProps } from "./ReviewTable";

/**
 * As many 11.5rem columns as fit the grid's width: two on a phone, four or five at 1280, six or
 * seven at 1920. The cards of a row stretch to the same height.
 */
const GRID_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-(--grid-gap) p-(--card-pad) max-sm:grid-cols-2 max-sm:gap-3 max-sm:p-3";

/** One page of the videos waiting for a decision as cards that play in place. */
export function ReviewGrid({
  items,
  now,
  seriesById,
  channelById,
  actions,
  onRowFocus,
}: ReviewViewProps) {
  return (
    <ul aria-label="Videos waiting for approval" className={GRID_CLASS}>
      {items.map((entry) => (
        <ReviewCard
          key={entry.item.id}
          entry={entry}
          now={now}
          seriesName={
            entry.item.seriesId ? (seriesById.get(entry.item.seriesId)?.name ?? null) : null
          }
          channelById={channelById}
          actions={actions}
          onFocus={() => onRowFocus(entry.item.id)}
        />
      ))}
    </ul>
  );
}

/** Placeholder cards in the grid's layout while the first page loads. */
export function ReviewGridSkeleton({ cards }: { cards: number }) {
  return (
    <div aria-hidden="true" className={GRID_CLASS}>
      {Array.from({ length: Math.min(cards, 15) }, (_, index) => (
        <div key={index} className="flex flex-col rounded-lg border bg-card shadow-card">
          <Skeleton className="aspect-reel w-full rounded-none rounded-t-lg" />
          <div className="flex flex-col gap-2 p-3">
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-2/5" />
            <Skeleton className="h-2.5 w-16" />
            <Skeleton className="mt-1 h-(--control-h-sm) w-full rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}
