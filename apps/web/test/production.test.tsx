import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { currentPath, renderApp } from "./support/render";
import { projectsPath, STUDIO_WORKSPACE_SLUG, studioSetup } from "./support/studio";

const boardPath = `/w/${STUDIO_WORKSPACE_SLUG}/production`;

describe("production board under projects", () => {
  it("renders the board under the Projects header with the Board tab active", async () => {
    const { db } = studioSetup();
    renderApp(boardPath, db);
    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
    const tabs = screen.getByRole("tablist", { name: "Projects views" });
    expect(within(tabs).getByRole("tab", { name: "Board" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(tabs).getByRole("tab", { name: "Projects" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.getByRole("button", { name: "New project" })).toBeVisible();
    await waitFor(() => expect(document.title).toMatch(/^Board · Unfolded Science/));
  });

  it("moves between the list and the board with the tabs", async () => {
    const { db } = studioSetup();
    const { user, router } = renderApp(projectsPath, db);
    await screen.findByRole("article", { name: "B-2 Spirit build ladder" });
    await user.click(screen.getByRole("tab", { name: "Board" }));
    await waitFor(() => expect(currentPath(router)).toBe(boardPath));
    await user.click(screen.getByRole("tab", { name: "Projects" }));
    await waitFor(() => expect(currentPath(router)).toBe(projectsPath));
  });
});
