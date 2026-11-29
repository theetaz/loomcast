import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import type { ReactNode } from "react";

export interface SettingsCardProps {
  title: string;
  /** Shown next to the title once the list has loaded. */
  count?: number | null;
  busy?: boolean;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * The list card used across Settings: a section card with the title, the count beside it and the
 * section's action on the right, its table or list running edge to edge below.
 */
export function SettingsCard({
  title,
  count,
  busy,
  action,
  children,
  className,
}: SettingsCardProps) {
  return (
    <SectionCard
      title={title}
      note={count !== null && count !== undefined ? <span className="tnum">{count}</span> : null}
      action={action}
      aria-busy={busy || undefined}
      flush
      className={cn("overflow-hidden", className)}
    >
      {children}
    </SectionCard>
  );
}

const ROWS = [
  { key: "a", width: "w-1/2" },
  { key: "b", width: "w-2/5" },
  { key: "c", width: "w-1/3" },
] as const;

/** Placeholder rows while a table loads; `columns` are the widths of the trailing cells. */
export function TableSkeleton({ columns }: { columns: readonly string[] }) {
  return (
    <div aria-hidden="true">
      <div className="h-9 border-divider border-b" />
      {ROWS.map((row) => (
        <div
          key={row.key}
          className="flex h-(--row-h) items-center gap-4 border-divider border-t px-(--card-pad) first:border-t-0"
        >
          <div className="flex-1">
            <Skeleton className={cn("h-3", row.width)} />
          </div>
          {columns.map((width, index) => (
            <Skeleton
              // Columns are fixed for a given table, so the index is a stable key.
              key={index}
              className={cn("h-2.5", width, index < columns.length - 2 && "max-sm:hidden")}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
