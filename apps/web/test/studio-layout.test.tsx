import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

// No browser here: these assert the classes and structure that keep the project page's columns
// level. The grid stretches both columns; the last card of the stack and the Discussion card fill
// their column; under `lg` Discussion is a tab instead of a column.

const original = window.matchMedia;

function setWide(wide: boolean) {
  window.matchMedia = (query: string) =>
    ({
      ...original(query),
      matches: query.includes("min-width: 1024px") ? wide : original(query).matches,
    }) as MediaQueryList;
}

const slot = (name: string) => {
  const element = document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
  if (!element) throw new Error(`No ${name}`);
  return element;
};

describe("studio project layout", () => {
  afterEach(() => {
    window.matchMedia = original;
  });

  it("puts Discussion in a second column at lg that ends level with the cards", async () => {
    setWide(true);
    const { db } = studioSetup();
    renderApp(projectPath(ids.tunnel), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });

    const grid = slot("project-grid");
    expect(grid).toHaveClass(
      "grid",
      "items-stretch",
      "lg:grid-cols-[minmax(0,1fr)_22rem]",
      "2xl:grid-cols-[minmax(0,1fr)_24rem]",
    );
    expect(grid.children).toHaveLength(2);
    // The stack's last card grows to the column's height.
    expect(slot("project-main")).toHaveClass("flex", "flex-col", "*:last:flex-1");
    expect(slot("project-main").lastElementChild).toHaveAccessibleName("Notes & files");
    const card = slot("discussion");
    expect(card).toHaveClass("flex", "h-full", "flex-col");
    expect(card.querySelector("form")).toHaveClass("sticky", "bottom-0");
    // At lg there is no Discussion tab.
    const tabs = screen.getByRole("tablist", { name: "Project sections" });
    expect(within(tabs).queryByRole("tab", { name: /Discussion/ })).not.toBeInTheDocument();
  });

  it("makes Discussion a tab under lg", async () => {
    setWide(false);
    const { db } = studioSetup();
    const { user } = renderApp(projectPath(ids.tunnel), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });

    const tabs = screen.getByRole("tablist", { name: "Project sections" });
    const tab = within(tabs).getByRole("tab", { name: "Discussion, 2" });
    expect(slot("project-discussion")).toHaveClass("max-lg:hidden");
    expect(slot("project-main")).not.toHaveClass("max-lg:hidden");

    await user.click(tab);
    expect(slot("project-main")).toHaveClass("max-lg:hidden");
    expect(slot("project-discussion")).not.toHaveClass("max-lg:hidden");
  });
});
