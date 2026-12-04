import { cn } from "@loomcast/ui/lib/cn";
import type * as React from "react";

/**
 * One image holding a grid of equal cells, filled row by row: `cols × rows` cells of
 * `cellW × cellH` pixels. Research keeps a post's keyframes as one such sprite.
 */
export interface SpriteGrid {
  url: string;
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
}

/** The cell's column and row, counted from 0. A cell past the grid clamps to the last one. */
export function spriteCellPosition(grid: SpriteGrid, cell: number): { col: number; row: number } {
  const last = grid.cols * grid.rows - 1;
  const index = Math.min(Math.max(0, Math.trunc(cell)), Math.max(0, last));
  return { col: index % grid.cols, row: Math.floor(index / grid.cols) };
}

function percent(index: number, count: number): string {
  // With one column (or row) there is nothing to move: 0%. Otherwise the cell's offset as a
  // share of the sprite's slack, which is what a percentage `background-position` measures.
  return count <= 1 ? "0%" : `${(index / (count - 1)) * 100}%`;
}

/**
 * The background that shows one cell of the sprite in a box of any size: the sprite scaled to
 * `cols × 100%` by `rows × 100%` of the box, moved so the cell fills it.
 */
export function spriteCellStyle(grid: SpriteGrid, cell: number): React.CSSProperties {
  const { col, row } = spriteCellPosition(grid, cell);
  return {
    backgroundImage: `url("${grid.url.replace(/"/g, "%22")}")`,
    backgroundSize: `${grid.cols * 100}% ${grid.rows * 100}%`,
    backgroundPosition: `${percent(col, grid.cols)} ${percent(row, grid.rows)}`,
    backgroundRepeat: "no-repeat",
  };
}

/**
 * One cell of a sprite at the cell's own aspect ratio. The box has its size before the image
 * loads (it is a background on a sized box), so nothing moves when the sprite arrives. `label`
 * names the frame for assistive technology; leave it out when the frame is decorative.
 */
function SpriteFrame({
  sprite,
  cell,
  label,
  className,
  style,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "role"> & {
  sprite: SpriteGrid;
  cell: number;
  label?: string;
}) {
  const a11y = label
    ? ({ role: "img", "aria-label": label } as const)
    : ({ "aria-hidden": true } as const);
  return (
    <div
      data-slot="sprite-frame"
      {...a11y}
      className={cn("relative w-full overflow-hidden rounded-md bg-muted", className)}
      style={{
        aspectRatio: `${sprite.cellW} / ${sprite.cellH}`,
        ...spriteCellStyle(sprite, cell),
        ...style,
      }}
      {...props}
    >
      {children}
    </div>
  );
}

export { SpriteFrame };
