// @vitest-environment jsdom
import {
  Heatmap,
  type HeatmapCell,
  heatmapLevel,
  WEEKDAY_LABELS,
} from "@loomcast/ui/components/Heatmap";
import {
  SpriteFrame,
  type SpriteGrid,
  spriteCellPosition,
  spriteCellStyle,
} from "@loomcast/ui/components/SpriteFrame";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(cleanup);

const SPRITE: SpriteGrid = { url: "/sprite.webp", cols: 6, rows: 2, cellW: 320, cellH: 568 };

describe("SpriteFrame", () => {
  it("finds each cell row by row and clamps cells past the grid", () => {
    expect(spriteCellPosition(SPRITE, 0)).toEqual({ col: 0, row: 0 });
    expect(spriteCellPosition(SPRITE, 5)).toEqual({ col: 5, row: 0 });
    expect(spriteCellPosition(SPRITE, 6)).toEqual({ col: 0, row: 1 });
    expect(spriteCellPosition(SPRITE, 11)).toEqual({ col: 5, row: 1 });
    expect(spriteCellPosition(SPRITE, 40)).toEqual({ col: 5, row: 1 });
    expect(spriteCellPosition(SPRITE, -1)).toEqual({ col: 0, row: 0 });
  });

  it("scales the sprite to the grid and moves each cell into the box", () => {
    expect(spriteCellStyle(SPRITE, 0)).toMatchObject({
      backgroundSize: "600% 200%",
      backgroundPosition: "0% 0%",
    });
    expect(spriteCellStyle(SPRITE, 3).backgroundPosition).toBe("60% 0%");
    expect(spriteCellStyle(SPRITE, 11).backgroundPosition).toBe("100% 100%");
    expect(spriteCellStyle(SPRITE, 7).backgroundPosition).toBe("20% 100%");
    // One row or one column has no slack to move along.
    const strip = { ...SPRITE, cols: 1, rows: 4 };
    expect(spriteCellStyle(strip, 2)).toMatchObject({
      backgroundSize: "100% 400%",
      backgroundPosition: "0% 66.66666666666666%",
    });
  });

  it("keeps the cell's aspect box before the image loads and names the frame", () => {
    render(<SpriteFrame sprite={SPRITE} cell={7} label="0:09, proof" />);
    const frame = screen.getByRole("img", { name: "0:09, proof" });
    expect(frame.style.aspectRatio).toBe("320 / 568");
    expect(frame.style.backgroundImage).toContain("/sprite.webp");
    expect(frame.style.backgroundPosition).toBe("20% 100%");
  });

  it("hides a decorative frame from assistive technology", () => {
    const { container } = render(<SpriteFrame sprite={SPRITE} cell={0} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("Heatmap", () => {
  it("shades in equal steps of the busiest cell and leaves empty cells blank", () => {
    expect(heatmapLevel(0, 8)).toBe(0);
    expect(heatmapLevel(1, 8)).toBe(1);
    expect(heatmapLevel(2, 8)).toBe(1);
    expect(heatmapLevel(3, 8)).toBe(2);
    expect(heatmapLevel(6, 8)).toBe(3);
    expect(heatmapLevel(8, 8)).toBe(4);
    expect(heatmapLevel(12, 8)).toBe(4);
    expect(heatmapLevel(3, 0)).toBe(0);
  });

  it("names every row and cell and marks the dotted cells", () => {
    const cells: HeatmapCell[][] = Array.from({ length: 7 }, (_, row) =>
      Array.from({ length: 24 }, (_, hour) => {
        if (row === 1 && hour === 18) return { value: 4, mark: true };
        if (row === 5 && hour === 9) return { value: 2 };
        return { value: 0 };
      }),
    );
    render(
      <Heatmap
        label="When they post"
        cells={cells}
        describeCell={(cell, row, column) =>
          `${WEEKDAY_LABELS[row]} ${String(column).padStart(2, "0")}:00: ${cell.value} posts`
        }
      />,
    );
    const table = screen.getByRole("table", { name: "When they post" });
    expect(
      within(table)
        .getAllByRole("rowheader")
        .map((th) => th.textContent),
    ).toEqual([...WEEKDAY_LABELS]);
    const busiest = within(table).getByRole("cell", { name: "Tue 18:00: 4 posts" });
    expect(busiest.getAttribute("data-level")).toBe("4");
    expect(busiest.hasAttribute("data-mark")).toBe(true);
    const saturday = within(table).getByRole("cell", { name: "Sat 09:00: 2 posts" });
    expect(saturday.getAttribute("data-level")).toBe("2");
    expect(saturday.hasAttribute("data-mark")).toBe(false);
    expect(
      within(table).getByRole("cell", { name: "Mon 00:00: 0 posts" }).getAttribute("data-level"),
    ).toBe("0");
    // Hours are labelled every three columns; every column still has a name.
    const hours = within(table).getAllByRole("columnheader").slice(1);
    expect(hours).toHaveLength(24);
    expect(hours[18]?.getAttribute("aria-label")).toBe("18");
    expect(hours[18]?.textContent).toBe("18");
    expect(hours[19]?.textContent).toBe("");
  });
});
