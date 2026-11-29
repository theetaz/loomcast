import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Sparkline } from "@loomcast/ui/components/sparkline";
import { Delta, StatGroup, StatTile } from "@loomcast/ui/components/stat-tile";
import { cn } from "@loomcast/ui/lib/cn";
import type { ReactNode } from "react";
import { BUSY_FADE } from "./chart-kit";
import type { Change } from "./shape";

export interface Kpi {
  id: string;
  label: string;
  /** Already formatted; `—` when there is nothing to show yet. */
  value: string;
  /** One line of context under the value. */
  detail?: ReactNode;
  /** The change against the previous period, when there is one to compare. */
  change?: Change | null;
  /** What the change compares against, for assistive technology: "the previous 30 days". */
  changeAgainst?: string;
  /** Values per bucket for a decorative sparkline. */
  spark?: readonly number[];
}

/** The headline figures: label, value, change and a line of context, with a sparkline. */
export function KpiTiles({ items, busy = false }: { items: readonly Kpi[]; busy?: boolean }) {
  return (
    <StatGroup aria-busy={busy || undefined} className={BUSY_FADE}>
      {items.map((item) => (
        <StatTile
          key={item.id}
          label={item.label}
          value={item.value}
          delta={
            item.change ? (
              <Delta direction={item.change.direction}>
                <span className="sr-only">
                  {item.change.direction === "flat"
                    ? "Unchanged"
                    : item.change.direction === "up"
                      ? "Up"
                      : "Down"}{" "}
                </span>
                {item.change.text}
                {item.changeAgainst ? (
                  <span className="sr-only"> from {item.changeAgainst}</span>
                ) : null}
              </Delta>
            ) : null
          }
          chart={
            item.detail || item.spark ? (
              <div className="-mt-2 flex flex-col gap-3">
                {item.detail ? (
                  <span className="block truncate text-muted-foreground text-xs tnum">
                    {item.detail}
                  </span>
                ) : null}
                {item.spark && item.spark.length > 1 ? <Sparkline values={item.spark} /> : null}
              </div>
            ) : undefined
          }
        />
      ))}
    </StatGroup>
  );
}

export function KpiTilesSkeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-divider shadow-card lg:grid-cols-4",
        className,
      )}
    >
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="flex flex-col gap-2.5 bg-card p-(--card-pad)">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-7 w-20" />
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-(--spark-h) w-full" />
        </div>
      ))}
    </div>
  );
}
