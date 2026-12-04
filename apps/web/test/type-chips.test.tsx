import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { nextFormats, TypeChips, typeCounts } from "@/features/library/TypeChips";

describe("type chips", () => {
  it("counts each type from byFormat and dims an empty one without dropping it", () => {
    render(
      <TypeChips
        value={[]}
        onChange={() => {}}
        counts={{ total: 12, byFormat: { reel: 9, carousel: 3 } }}
      />,
    );
    const chips = screen.getByRole("toolbar", { name: "Type" });
    expect(
      within(chips)
        .getAllByRole("button")
        .map((chip) => chip.getAttribute("aria-label")),
    ).toEqual([
      "All, 12",
      "Reels, 9",
      "Videos, 0",
      "Carousels, 3",
      "Photos, 0",
      "Stories, 0",
      "Text, 0",
    ]);
    const stories = within(chips).getByRole("button", { name: "Stories, 0" });
    expect(stories).toHaveAttribute("data-empty", "true");
    expect(stories).toHaveClass("opacity-60");
    expect(within(chips).getByRole("button", { name: "Reels, 9" })).not.toHaveAttribute(
      "data-empty",
    );
  });

  it("keeps a slot for each number while the counts load", () => {
    const { container } = render(<TypeChips value={[]} onChange={() => {}} counts={undefined} />);
    expect(container.querySelectorAll("[data-count-pending]")).toHaveLength(7);
    expect(container.querySelectorAll("[data-count]")).toHaveLength(0);
  });

  it("shows the total alone while the server does not count per type", () => {
    const { container } = render(
      <TypeChips value={[]} onChange={() => {}} counts={{ total: 4, byFormat: null }} />,
    );
    expect(screen.getByRole("button", { name: "All, 4" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reels" })).not.toHaveAttribute("data-empty");
    expect(container.querySelectorAll("[data-count-pending]")).toHaveLength(0);
  });

  it("adds a type, and All clears them", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <TypeChips value={[]} onChange={onChange} counts={{ total: 1, byFormat: null }} />,
    );
    await user.click(screen.getByRole("button", { name: "Stories" }));
    expect(onChange).toHaveBeenLastCalledWith(["story"]);

    rerender(
      <TypeChips value={["story"]} onChange={onChange} counts={{ total: 1, byFormat: null }} />,
    );
    await user.click(screen.getByRole("button", { name: "All, 1" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("orders pressed types and reads byFormat when the counts carry it", () => {
    expect(nextFormats([], ["all", "text", "reel"])).toEqual(["reel", "text"]);
    expect(nextFormats(["reel"], ["reel", "all"])).toEqual([]);
    expect(nextFormats(["reel"], [])).toEqual([]);
    expect(typeCounts(undefined)).toBeUndefined();
    // An answer from a server without format counts.
    expect(
      typeCounts({ total: 3, byState: {} } as unknown as Parameters<typeof typeCounts>[0]),
    ).toEqual({ total: 3, byFormat: null });
    expect(
      typeCounts({ total: 3, byState: {}, byFormat: { image: 3 } } as Parameters<
        typeof typeCounts
      >[0]),
    ).toEqual({ total: 3, byFormat: { image: 3 } });
  });
});
