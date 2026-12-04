import type { ApprovalItem } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useMemo } from "react";
import { type Origin, originBack } from "@/app/nav/origin";
import { approvalsQueryOptions, compareApprovals } from "@/features/approvals/queries";
import { ItemLink } from "./ItemLink";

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

/** The words for "Back to …" when the origin's label is not plain text (a series' name). */
function backName(origin: Origin, label: ReactNode): string {
  if (typeof label === "string") return label;
  if (origin.key === "series") return "the series";
  if (origin.key === "analytics-series") return "the series' analytics";
  if (origin.key === "skill") return origin.id;
  return "the list";
}

/** A router link to a full address (path and query), such as the origin's `originHref`. */
function HrefLink({ href, ...props }: { href: string } & Omit<ComponentProps<"a">, "href">) {
  const router = useRouter();
  const url = new URL(href, "http://loomcast.invalid");
  return (
    <Link
      {...props}
      to={url.pathname}
      search={router.options.parseSearch(url.search)}
      hash={url.hash.slice(1) || undefined}
    />
  );
}

/**
 * The way back to where the video was opened from (the list as it was left, when the history
 * remembers it), and while the video is in review its place in the queue with the videos before
 * and after it. The neighbours keep the origin, so stepping still leads back to the same list.
 */
export function OriginNav({
  origin,
  workspaceSlug,
  place,
}: {
  origin: Origin;
  workspaceSlug: string;
  place: QueuePlace | null;
}) {
  const originHref = useRouterState({ select: (state) => state.location.state.originHref });
  const back = originBack(origin, workspaceSlug, originHref);

  return (
    <nav aria-label={place ? "Review queue" : "Back"} className="flex items-center gap-1">
      <Button asChild variant="ghost" size="sm" className="-ml-2 min-w-0 text-text-2">
        <HrefLink href={back.href} aria-label={`Back to ${backName(origin, back.label)}`}>
          <ChevronLeftIcon aria-hidden="true" />
          <span className="truncate">{back.label}</span>
        </HrefLink>
      </Button>
      {place ? (
        <>
          <span className="ml-1 shrink-0 text-muted-foreground text-sm tabular-nums">
            {place.position} of {place.total}
          </span>
          <NeighbourLink itemId={place.previous} origin={origin} label="Previous video in review">
            <ChevronLeftIcon aria-hidden="true" />
          </NeighbourLink>
          <NeighbourLink itemId={place.next} origin={origin} label="Next video in review">
            <ChevronRightIcon aria-hidden="true" />
          </NeighbourLink>
        </>
      ) : null}
    </nav>
  );
}

function NeighbourLink({
  itemId,
  origin,
  label,
  children,
}: {
  itemId: string | null;
  origin: Origin;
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
      <ItemLink itemId={itemId} from={origin} keepOrigin aria-label={label}>
        {children}
      </ItemLink>
    </Button>
  );
}
