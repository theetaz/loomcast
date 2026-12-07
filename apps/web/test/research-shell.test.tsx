import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { researchTabPath } from "@/features/research/links";
import { currentPath, renderApp } from "./support/render";
import { RESEARCH_WORKSPACE_SLUG, researchBase, researchSetup } from "./support/research";

function tabs() {
  return screen.getByRole("tablist", { name: "Research views" });
}

describe("research area", () => {
  it("opens on Ideas under Plan, with a tab for each view", async () => {
    const { db } = researchSetup();
    renderApp(researchBase, db);

    await screen.findByRole("heading", { name: "Research", level: 1 });
    const list = tabs();
    expect(
      within(list)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual([
      // Today's open ideas.
      expect.stringMatching(/^Ideas/),
      "Landscape",
      // Tracked pages (active and paused) and their listed posts; queued and running tasks.
      expect.stringMatching(/^Pages/),
      expect.stringMatching(/^Posts/),
      expect.stringMatching(/^Activity/),
    ]);
    expect(within(list).getByRole("tab", { name: /^Ideas/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await waitFor(() =>
      expect(within(tabs()).getByRole("tab", { name: /^Pages, \d+$/ })).toBeVisible(),
    );
    expect(within(tabs()).getByRole("tab", { name: /^Activity, \d+$/ })).toBeVisible();

    const nav = screen.getByRole("navigation", { name: "Workspace" });
    const row = within(nav).getByRole("link", { name: "Research" });
    expect(row).toHaveAttribute("href", researchBase);
    expect(row).toHaveAttribute("data-active", "true");
  });

  it("counts tracked pages, their posts and the tasks on their way", async () => {
    const { db, seed } = researchSetup();
    renderApp(researchBase, db);
    const tracked = Object.values(seed.pages).filter(
      (page) => page.status === "active" || page.status === "paused",
    );
    const posts = tracked.reduce((sum, page) => sum + page.postCount, 0);
    expect(
      await within(await screen.findByRole("tablist")).findByRole("tab", {
        name: `Pages, ${tracked.length}`,
      }),
    ).toBeVisible();
    expect(within(tabs()).getByRole("tab", { name: `Posts, ${posts}` })).toBeVisible();
  });

  it("moves between the tabs by address", async () => {
    const { db } = researchSetup();
    const { user, router } = renderApp(researchBase, db);
    await screen.findByRole("heading", { name: "Research", level: 1 });

    await user.click(within(tabs()).getByRole("tab", { name: /^Pages/ }));
    await waitFor(() => expect(currentPath(router)).toBe(`${researchBase}/pages`));
    expect(within(tabs()).getByRole("tab", { name: /^Pages/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.click(within(tabs()).getByRole("tab", { name: /^Activity/ }));
    await waitFor(() => expect(currentPath(router)).toBe(`${researchBase}/activity`));

    await user.click(within(tabs()).getByRole("tab", { name: "Landscape" }));
    await waitFor(() => expect(currentPath(router)).toBe(`${researchBase}/landscape`));

    await user.click(within(tabs()).getByRole("tab", { name: /^Ideas/ }));
    await waitFor(() => expect(currentPath(router)).toBe(researchBase));
  });

  it("names each tab's address, the posts list by path", () => {
    expect(researchTabPath(RESEARCH_WORKSPACE_SLUG, "ideas")).toBe(researchBase);
    expect(researchTabPath(RESEARCH_WORKSPACE_SLUG, "landscape")).toBe(`${researchBase}/landscape`);
    expect(researchTabPath(RESEARCH_WORKSPACE_SLUG, "posts")).toBe(`${researchBase}/posts`);
  });

  it("finds Research in the command palette by its old name", async () => {
    const { db } = researchSetup({ empty: true });
    const { user } = renderApp(`/w/${RESEARCH_WORKSPACE_SLUG}`, db);
    await user.click(await screen.findByRole("button", { name: /search or jump to/i }));
    await user.keyboard("competitors");
    const goTo = await screen.findByRole("group", { name: "Go to" });
    await waitFor(() =>
      expect(within(goTo).getAllByRole("option")[0]).toHaveTextContent(/^Research/),
    );
  });
});
