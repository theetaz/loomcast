import type { ApprovalItem } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { approvalsQueryOptions, compareApprovals } from "@/features/approvals/queries";

export interface QueuePlace {
  /** 1-based. */
  position: number;
  total: number;
  previous: string | null;
  next: string | null;
}

/**
 * Where an item sits among the videos in review, in the Review page's order (the nearest slot
 * first, then the longest waiting), or null when it isn't in review.
 */
export function queuePlace(entries: readonly ApprovalItem[], itemId: string): QueuePlace | null {
  const sorted = [...entries].sort(compareApprovals);
  const index = sorted.findIndex((entry) => entry.item.id === itemId);
  if (index < 0) return null;
  return {
    position: index + 1,
    total: sorted.length,
    previous: sorted[index - 1]?.item.id ?? null,
    next: sorted[index + 1]?.item.id ?? null,
  };
}

/** The item's place in the review queue while it is in review; null otherwise. */
export function useQueuePlace(
  item: { id: string; state: string },
  workspaceId: string,
): QueuePlace | null {
  const inbox = useQuery({
    ...approvalsQueryOptions(workspaceId),
    enabled: item.state === "review",
  });
  return useMemo(
    () => (item.state === "review" ? queuePlace(inbox.data?.items ?? [], item.id) : null),
    [inbox.data, item.id, item.state],
  );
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
  const inbox = useQuery(approvalsQueryOptions(workspaceId));
  const place = useMemo(() => queuePlace(inbox.data?.items ?? [], itemId), [inbox.data, itemId]);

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
