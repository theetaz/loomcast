import { Button } from "@loomcast/ui/components/button";
import { RotateCwIcon } from "lucide-react";
import { staleListLabel, useStaleList } from "@/lib/stale-lists";

/**
 * "3 new · Refresh" or "List changed · Refresh" for a paged table whose rows changed elsewhere.
 * The rows on screen never move on their own; this reads the page again when the reader asks.
 */
export function StaleListPill({
  listKey,
  onRefresh,
  refreshing = false,
}: {
  listKey: string;
  onRefresh: () => void;
  refreshing?: boolean;
}) {
  const stale = useStaleList(listKey);
  if (!stale) return null;
  return (
    <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
      <RotateCwIcon aria-hidden="true" className={refreshing ? "motion-safe:animate-spin" : ""} />
      {staleListLabel(stale)} · Refresh
    </Button>
  );
}
