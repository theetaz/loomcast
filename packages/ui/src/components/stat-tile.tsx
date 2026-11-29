import { cn } from "@loomcast/ui/lib/cn";
import { ArrowDownRightIcon, ArrowRightIcon, ArrowUpRightIcon } from "lucide-react";
import type * as React from "react";

/**
 * KPI tiles. A StatGroup is one card holding a row of tiles split by hairlines (it wraps to
 * two columns on narrow screens); a StatTile is a label, a figure, an optional change and an
 * optional sparkline. Figures come from real data only; leave a tile out rather than invent one.
 *
 *   <StatGroup>
 *     <StatTile label="Views · 30 days" value="61.4K" delta={<Delta direction="up">18.2%</Delta>} />
 *   </StatGroup>
 */
function StatGroup({ className, ...props }: React.ComponentProps<"dl">) {
  return (
    <dl
      data-slot="stat-group"
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-divider shadow-card lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none",
        "max-lg:[&>:last-child:nth-child(odd)]:col-span-2",
        className,
      )}
      {...props}
    />
  );
}

function StatTile({
  label,
  value,
  delta,
  chart,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  label: React.ReactNode;
  value: React.ReactNode;
  /** A change next to the figure, usually a Delta. */
  delta?: React.ReactNode;
  /** A sparkline or other small visual under the figure. */
  chart?: React.ReactNode;
}) {
  return (
    <div
      data-slot="stat-tile"
      className={cn("flex min-w-0 flex-col gap-1.5 bg-card p-(--card-pad)", className)}
      {...props}
    >
      <dt className="truncate text-muted-foreground text-sm">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-semibold text-2xl text-foreground tracking-tight tnum">{value}</span>
        {delta}
      </dd>
      {chart ? <dd className="mt-2">{chart}</dd> : null}
    </div>
  );
}

const DELTA_ICONS = { up: ArrowUpRightIcon, down: ArrowDownRightIcon, flat: ArrowRightIcon };

/**
 * A change in a figure. `direction` is which way the number went; `good` says whether that is
 * good news, which picks the colour (green or red; flat is neutral). Spell the change out in
 * the children, such as "18.2%" or "3 missed": the arrow is decorative.
 */
function Delta({
  direction,
  good = direction === "up",
  className,
  children,
  ...props
}: React.ComponentProps<"span"> & { direction: "up" | "down" | "flat"; good?: boolean }) {
  const Icon = DELTA_ICONS[direction];
  return (
    <span
      data-slot="delta"
      data-direction={direction}
      className={cn(
        "inline-flex items-center gap-0.5 text-sm tnum",
        direction === "flat" ? "text-muted-foreground" : good ? "text-success" : "text-destructive",
        className,
      )}
      {...props}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {children}
    </span>
  );
}

export { Delta, StatGroup, StatTile };
