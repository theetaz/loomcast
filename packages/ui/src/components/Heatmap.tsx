import { cn } from "@loomcast/ui/lib/cn";
import type * as React from "react";

/** One cell: its count, and an optional dot (such as "the posts here did well"). */
export interface HeatmapCell {
  value: number;
  mark?: boolean;
}

/** Shades above empty; a cell's level is 0 (empty) or 1 to this. */
export const HEATMAP_LEVELS = 4;

const LEVEL_CLASSES = [
  "bg-muted",
  "bg-chart-1/25",
  "bg-chart-1/50",
  "bg-chart-1/75",
  "bg-chart-1",
] as const;

/**
 * A cell's shade: 0 for nothing, else 1 to `levels` in equal steps of `max`, so the busiest
 * cell is always the darkest and any non-zero cell is visible.
 */
export function heatmapLevel(value: number, max: number, levels = HEATMAP_LEVELS): number {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.min(levels, Math.max(1, Math.ceil((value / max) * levels)));
}

/** Monday first, as the research schedule counts weekdays. */
export const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** `00` to `23`. */
export const HOUR_LABELS = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));

/**
 * A grid of shaded cells, such as weekday by hour. It is a table: each row is named by its row
 * label, each cell by `describeCell` (e.g. "Tue 18:00: 4 posts"), so a screen reader can walk
 * it. Column labels show every `tickEvery` columns to keep the axis readable at any width.
 */
function Heatmap({
  cells,
  label,
  rowLabels = WEEKDAY_LABELS,
  columnLabels = HOUR_LABELS,
  describeCell,
  max,
  tickEvery = 3,
  className,
  ...props
}: Omit<React.ComponentProps<"table">, "children"> & {
  cells: readonly (readonly HeatmapCell[])[];
  label: string;
  rowLabels?: readonly string[];
  columnLabels?: readonly string[];
  describeCell: (cell: HeatmapCell, row: number, column: number) => string;
  /** The value of the darkest shade; the largest cell when left out. */
  max?: number;
  tickEvery?: number;
}) {
  const top = max ?? Math.max(0, ...cells.flatMap((row) => row.map((cell) => cell.value)));
  const columns = Math.max(0, ...cells.map((row) => row.length));

  return (
    <table
      data-slot="heatmap"
      aria-label={label}
      className={cn("w-full table-fixed border-separate border-spacing-0.5", className)}
      {...props}
    >
      <thead>
        <tr>
          <th scope="col" className="w-8">
            <span className="sr-only">Day</span>
          </th>
          {Array.from({ length: columns }, (_, column) => (
            <th
              // biome-ignore lint/suspicious/noArrayIndexKey: columns are positions
              key={column}
              scope="col"
              aria-label={columnLabels[column]}
              className="p-0 text-left font-normal text-2xs text-muted-foreground tnum"
            >
              <span aria-hidden="true">
                {column % tickEvery === 0 ? columnLabels[column] : null}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {cells.map((row, rowIndex) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positions
          <tr key={rowIndex}>
            <th
              scope="row"
              className="pr-1 text-left font-normal text-2xs text-muted-foreground leading-none"
            >
              {rowLabels[rowIndex]}
            </th>
            {row.map((cell, column) => {
              const level = heatmapLevel(cell.value, top);
              return (
                <td
                  // biome-ignore lint/suspicious/noArrayIndexKey: columns are positions
                  key={column}
                  aria-label={describeCell(cell, rowIndex, column)}
                  data-level={level}
                  data-mark={cell.mark ? "" : undefined}
                  className="p-0"
                >
                  <div
                    className={cn(
                      "relative flex aspect-square w-full items-center justify-center rounded-[2px]",
                      LEVEL_CLASSES[level],
                    )}
                  >
                    {cell.mark ? (
                      <span
                        aria-hidden="true"
                        className="size-1 rounded-full bg-foreground ring-1 ring-card"
                      />
                    ) : null}
                  </div>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export { Heatmap };
