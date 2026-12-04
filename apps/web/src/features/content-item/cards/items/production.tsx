import type { ContentItemDetail } from "@loomcast/contracts";
import { useQuery } from "@tanstack/react-query";
import { ChangesRequestedLine } from "@/features/production/ChangesRequestedLine";
import { ProgressDetail } from "@/features/production/ProgressSteps";
import { progressItemQueryOptions, useProgressLive } from "@/features/production/queries";
import type { ItemCard } from "../registry";

/**
 * The item's production steps, when a producer outside Loomcast reported them, and the request for
 * changes that sent it back to the script since.
 */
function ProductionCard({ detail }: { detail: ContentItemDetail }) {
  useProgressLive();
  const progress = useQuery(progressItemQueryOptions(detail.item.id));
  if (!progress.data) return null;
  return (
    <section
      aria-labelledby="item-production-title"
      className="flex flex-col gap-3 rounded-xl bg-card p-(--card-pad) shadow-card"
    >
      <h2 id="item-production-title" className="text-heading text-foreground">
        Production
      </h2>
      {progress.data.changesRequested ? (
        <ChangesRequestedLine
          request={progress.data.changesRequested}
          showTime
          className="rounded-lg bg-warning/10 p-2.5"
        />
      ) : null}
      <ProgressDetail progress={progress.data} />
    </section>
  );
}

export const card: ItemCard = {
  id: "production",
  placement: "rail",
  order: 5,
  component: ProductionCard,
};
