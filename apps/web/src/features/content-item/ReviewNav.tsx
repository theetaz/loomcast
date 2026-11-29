import type { ContentItem } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { compareQueue, reviewQueueQueryOptions } from "@/features/review-queue/queries";

export interface QueuePlace {
  /** 1-based. */
  position: number;
  total: number;
  previous: string | null;
  next: string | null;
}

/** Where an item sits in the review queue (in the queue's order), or null when it isn't in it. */
export function queuePlace(items: readonly ContentItem[], itemId: string): QueuePlace | null {
  const sorted = [...items].sort(compareQueue);
  const index = sorted.findIndex((item) => item.id === itemId);
  if (index < 0) return null;
  return {
    position: index + 1,
    total: sorted.length,
    previous: sorted[index - 1]?.id ?? null,
    next: sorted[index + 1]?.id ?? null,
  };
}

/**
 * Back to the review queue, the item's place in it, and the videos before and after it, so a
 * reviewer can go through the queue without leaving the page.
 */
export function ReviewNav({
  itemId,
  workspaceId,
  workspaceSlug,
}: {
  itemId: string;
  workspaceId: string;
  workspaceSlug: string;
}) {
  const queue = useInfiniteQuery(reviewQueueQueryOptions(workspaceId));
  const place = useMemo(
    () => queuePlace(queue.data?.pages.flatMap((page) => page.items) ?? [], itemId),
    [queue.data, itemId],
  );

  return (
    <nav aria-label="Review queue" className="flex items-center gap-1">
      <Button asChild variant="ghost" size="sm" className="-ml-2 text-text-2">
        <Link to="/w/$workspace/review" params={{ workspace: workspaceSlug }}>
          <ChevronLeftIcon aria-hidden="true" />
          Review
        </Link>
      </Button>
      {place ? (
        <>
          <span className="ml-1 text-muted-foreground text-sm tabular-nums">
            {place.position} of {place.total}
          </span>
          <NeighbourLink
            itemId={place.previous}
            workspaceSlug={workspaceSlug}
            label="Previous video in review"
          >
            <ChevronLeftIcon aria-hidden="true" />
          </NeighbourLink>
          <NeighbourLink
            itemId={place.next}
            workspaceSlug={workspaceSlug}
            label="Next video in review"
          >
            <ChevronRightIcon aria-hidden="true" />
          </NeighbourLink>
        </>
      ) : null}
    </nav>
  );
}

function NeighbourLink({
  itemId,
  workspaceSlug,
  label,
  children,
}: {
  itemId: string | null;
  workspaceSlug: string;
  label: string;
  children: ReactNode;
}) {
  if (!itemId) {
    return (
      <Button variant="ghost" size="icon-sm" disabled aria-label={label}>
        {children}
      </Button>
    );
  }
  return (
    <Button asChild variant="ghost" size="icon-sm">
      <Link
        to="/w/$workspace/content/$itemId"
        params={{ workspace: workspaceSlug, itemId }}
        aria-label={label}
      >
        {children}
      </Link>
    </Button>
  );
}
