import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import type { ReactNode } from "react";

/** The frame every series card uses: a section card with a title and an optional action. */
export function SeriesCardFrame({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <SectionCard title={title} action={action} contentClassName="flex flex-col gap-3">
      {children}
    </SectionCard>
  );
}

/**
 * A placeholder line the height of one line of the text it stands in for: `className` sets that
 * text's size (`text-body`, `text-small`…) and `bar` the bar's width.
 */
export function LineSkeleton({ className, bar }: { className?: string; bar: string }) {
  return (
    <div aria-hidden="true" className={cn("flex h-[1lh] items-center", className)}>
      <Skeleton className={cn("h-3", bar)} />
    </div>
  );
}

const FACT_BARS = ["w-28", "w-20", "w-24", "w-32", "w-16"] as const;

/** Placeholder for a card's facts: `rows` label and value pairs in the facts' own grid. */
export function FactsSkeleton({ rows }: { rows: number }) {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-control"
    >
      {FACT_BARS.slice(0, rows).map((bar) => [
        <LineSkeleton key={`${bar}-label`} bar="w-14" />,
        <LineSkeleton key={bar} bar={bar} />,
      ])}
    </div>
  );
}
