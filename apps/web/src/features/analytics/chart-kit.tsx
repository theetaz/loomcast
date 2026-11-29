import { cn } from "@loomcast/ui/lib/cn";
import { ChartColumnBigIcon } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";

// Small pieces every analytics chart shares: motion, the chart-sized "not enough data" note and
// the visually hidden table each chart carries.

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribeMotion(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener?.("change", onChange);
  return () => query.removeEventListener?.("change", onChange);
}

/** Whether charts should animate: not when the reader asked for reduced motion. */
export function useChartAnimation(): boolean {
  const reduced = useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia?.(REDUCED_MOTION).matches ?? false,
    () => true,
  );
  return !reduced;
}

/** Dims a section while a new range loads over the previous numbers. */
export const BUSY_FADE =
  "transition-opacity duration-150 ease-out motion-reduce:transition-none aria-busy:opacity-60";

/** Why a chart shows a message instead of marks. */
export interface ChartNotice {
  title: string;
  description?: ReactNode;
}

/** A quiet message in the chart's own space, so the card keeps its size. */
export function ChartNote({ notice, className }: { notice: ChartNotice; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1 rounded-lg bg-muted px-6 text-center",
        className,
      )}
    >
      <ChartColumnBigIcon aria-hidden="true" className="mb-1 size-4 text-muted-foreground" />
      <p className="font-medium text-foreground text-sm">{notice.title}</p>
      {notice.description ? (
        <p className="max-w-sm text-pretty text-muted-foreground text-sm">{notice.description}</p>
      ) : null}
    </div>
  );
}

/**
 * The values behind a chart as a table for assistive technology. Charts are pictures; this is
 * what a screen reader reads instead.
 */
export function ChartDataTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: readonly string[];
  rows: readonly { id: string; cells: readonly string[] }[];
}) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          {columns.map((column, index) => (
            <th key={`${column}-${index}`} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            {row.cells.map((cell, index) =>
              index === 0 ? (
                <th key={`${row.id}-${index}`} scope="row">
                  {cell}
                </th>
              ) : (
                <td key={`${row.id}-${index}`}>{cell}</td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
