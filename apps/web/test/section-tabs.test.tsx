import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SectionTabs } from "@/components/SectionTabs";

describe("section tabs", () => {
  it("names a tab with its count and leaves a zero out", () => {
    render(
      <SectionTabs
        label="Review sections"
        tabs={[
          { value: "waiting", label: "To review", count: 6 },
          { value: "missed", label: "Missed posts", count: 0, countTone: "destructive" },
          { value: "other", label: "Other", count: 2, countTone: "destructive" },
        ]}
        value="waiting"
        onValueChange={vi.fn()}
      >
        <p>Open section</p>
      </SectionTabs>,
    );
    const list = screen.getByRole("tablist", { name: "Review sections" });
    const waiting = within(list).getByRole("tab", { name: "To review, 6" });
    expect(waiting).toHaveTextContent("To review6");
    expect(waiting.querySelector("[data-count]")).toHaveClass("text-muted-foreground");
    const missed = within(list).getByRole("tab", { name: "Missed posts" });
    expect(missed.querySelector("[data-count]")).toBeNull();
    expect(
      within(list).getByRole("tab", { name: "Other, 2" }).querySelector("[data-count]"),
    ).toHaveClass("text-destructive");
    expect(screen.getByText("Open section")).toBeInTheDocument();
  });

  it("keeps a loading count's place without announcing it", () => {
    render(
      <SectionTabs
        label="Review sections"
        tabs={[
          { value: "waiting", label: "To review", count: null },
          { value: "missed", label: "Missed posts", count: 0 },
        ]}
        value="waiting"
        onValueChange={vi.fn()}
      >
        <p>Open section</p>
      </SectionTabs>,
    );
    const waiting = screen.getByRole("tab", { name: "To review" });
    const slot = waiting.querySelector("[data-count-pending]");
    expect(slot).toHaveClass("invisible", "ml-1.5", "text-xs");
    expect(slot).toHaveAttribute("aria-hidden", "true");
    expect(waiting.querySelector("[data-count]")).toBeNull();
    const missed = screen.getByRole("tab", { name: "Missed posts" });
    expect(missed.querySelector("[data-count-pending]")).toBeNull();
  });
});
