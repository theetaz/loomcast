import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

// No browser here: these assert the classes and structure that keep the project page's columns
// level. From `lg` the side column (the project's chat or discussion) is sticky at the
// viewport's height; the tabs' column is at least as tall and its last card fills it, so the two
// columns end level. Under `lg` Chat and Discussion are tabs instead.

const original = window.matchMedia;

function setWidth(width: number) {
  window.matchMedia = (query: string) => {
    const min = /min-width: (\d+)px/.exec(query)?.[1];
    return {
      ...original(query),
      matches: min ? width >= Number(min) : original(query).matches,
    } as MediaQueryList;
  };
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

  it.each([1280, 1440, 1920])(
    "puts the chat beside the tabs at %ipx, ending level",
    async (width) => {
      setWidth(width);
      const { db } = studioSetup();
      renderApp(projectPath(ids.tunnel), db);
      await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });

      const grid = slot("project-grid");
      expect(grid).toHaveClass(
        "grid",
        "items-stretch",
        "lg:grid-cols-[minmax(0,1fr)_22rem]",
        "xl:grid-cols-[minmax(0,1fr)_24rem]",
        "2xl:grid-cols-[minmax(0,1fr)_26rem]",
      );
      expect(grid.style.getPropertyValue("--stage-h")).toContain("100svh");
      expect(grid.children).toHaveLength(2);
      // The tabs' column is at least the chat's height and its last card grows to fill it.
      const main = slot("project-main");
      expect(main).toHaveClass("flex", "flex-col", "min-h-(--stage-h)");
      expect(main.className).toContain("[&_[data-slot=tabs-content]>*:last-child]:flex-1");
      expect(slot("tabs-content").lastElementChild).toHaveAccessibleName(/^Notes & files/);
      // The side column sticks under the top bar at the viewport's height, chat first.
      const sticky = slot("project-side").firstElementChild;
      expect(sticky).toHaveClass("sticky", "h-(--stage-h)", "flex", "flex-col");
      const chat = within(slot("project-side")).getByRole("region", { name: "Chat" });
      expect(chat).toHaveClass("flex", "h-full", "flex-col");
      const tabs = screen.getByRole("tablist", { name: "Project sections" });
      expect(within(tabs).queryByRole("tab", { name: /Discussion/ })).not.toBeInTheDocument();
      expect(within(tabs).queryByRole("tab", { name: "Chat" })).not.toBeInTheDocument();
    },
  );

  it("keeps the side column on every tab and stage", async () => {
    setWidth(1440);
    const { db } = studioSetup();
    const { user } = renderApp(projectPath(ids.tunnel), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    const tabs = screen.getByRole("tablist", { name: "Project sections" });
    await user.click(within(tabs).getByRole("tab", { name: "Pipeline" }));
    expect(within(slot("project-side")).getByRole("region", { name: "Chat" })).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Voice, Pending" }));
    // Choosing a stage opens it on Workspace; the chat stays.
    expect(within(tabs).getByRole("tab", { name: "Workspace" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(slot("project-side")).getByRole("region", { name: "Chat" })).toBeVisible();
  });

  it("switches the side column to Discussion, which scrolls inside", async () => {
    setWidth(1280);
    const { db } = studioSetup();
    const { user } = renderApp(projectPath(ids.tunnel), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    const toggle = within(slot("project-side")).getByRole("radiogroup", {
      name: "Show in the column",
    });
    expect(within(toggle).getByRole("radio", { name: "Chat" })).toBeChecked();
    await user.click(within(toggle).getByRole("radio", { name: "Discussion" }));
    const card = slot("discussion");
    expect(card).toHaveClass("flex", "h-full", "min-h-0", "flex-col");
    expect(card.querySelector("[data-slot=scroll-area]")).toHaveClass("min-h-0", "flex-1");
    expect(card.querySelector("form")).toHaveClass("sticky", "bottom-0");
  });

  it("makes Chat and Discussion tabs under lg, chat first", async () => {
    setWidth(800);
    const { db } = studioSetup();
    const { user } = renderApp(projectPath(ids.tunnel), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });

    expect(document.querySelector("[data-slot=project-side]")).not.toBeInTheDocument();
    const tabs = screen.getByRole("tablist", { name: "Project sections" });
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Workspace", "Pipeline", "Outputs", "Chat", "Discussion2"]);
    await user.click(within(tabs).getByRole("tab", { name: "Discussion, 2" }));
    expect(screen.getByRole("region", { name: "Discussion" })).toBeVisible();
    expect(screen.queryByRole("tabpanel", { name: /Research/ })).not.toBeInTheDocument();
  });
});
