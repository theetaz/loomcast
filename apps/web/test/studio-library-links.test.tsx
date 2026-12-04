import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockContentItem } from "@/mocks/content";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

function setup() {
  const base = studioSetup();
  const linked = mockContentItem({
    workspaceId: base.workspace.id,
    title: "B-2 Spirit: how it hides",
    state: "review",
    format: "reel",
  });
  const free = mockContentItem({
    workspaceId: base.workspace.id,
    title: "Tunnel boring machine reel",
    state: "idea",
  });
  base.db.contentItems.push(linked.item, free.item);
  base.db.contentVersions.push(...linked.versions, ...free.versions);
  const b2 = base.studio.projects.find((project) => project.id === ids.b2);
  if (b2) b2.itemIds = [linked.item.id];
  return { ...base, linked: linked.item, free: free.item };
}

describe("studio project outputs in the Library", () => {
  it("lists the linked items, the first as primary, with the project in their trail", async () => {
    const { db, linked } = setup();
    renderApp(`${projectPath(ids.b2)}?tab=outputs`, db);
    await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
    const tabs = screen.getByRole("tablist", { name: "Project sections" });
    expect(within(tabs).getByRole("tab", { name: "Outputs, 1" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const list = await screen.findByRole("list", { name: "Linked Library items" });
    const link = within(list).getByRole("link", { name: linked.title });
    expect(link).toHaveAttribute("href", `/w/unfolded/content/${linked.id}?from=project.${ids.b2}`);
    expect(within(list).getByText("Primary")).toBeVisible();
  });

  it("links an item from the header menu and unlinks it", async () => {
    const { db, free, studio } = setup();
    const { user } = renderApp(`${projectPath(ids.tunnel)}?tab=outputs`, db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    expect(await screen.findByText("No Library items yet")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Project actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Link a Library item" }));
    const dialog = await screen.findByRole("dialog", { name: "Link a Library item" });
    await user.click(await within(dialog).findByRole("button", { name: `Link ${free.title}` }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(
      within(await screen.findByRole("list", { name: "Linked Library items" })).getByRole("link", {
        name: free.title,
      }),
    ).toBeVisible();
    expect(studio.projects.find((project) => project.id === ids.tunnel)?.itemIds).toEqual([
      free.id,
    ]);

    await user.click(screen.getByRole("button", { name: `Unlink ${free.title}` }));
    expect(await screen.findByText("No Library items yet")).toBeVisible();
  });

  it("starts a new idea from the project and links it", async () => {
    const { db, studio } = setup();
    const requests = recordRequests();
    const { user } = renderApp(`${projectPath(ids.tunnel)}?tab=outputs`, db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    await user.click(await screen.findByRole("button", { name: "New idea from this project" }));
    await waitFor(() =>
      expect(studio.projects.find((project) => project.id === ids.tunnel)?.itemIds).toHaveLength(1),
    );
    expect(
      requests.find((request) => request.path.endsWith("/content") && request.method === "POST")
        ?.body,
    ).toEqual({
      title: "How a hole becomes a tunnel",
      pitch: "Build Ladder reel on tunnel boring machines: each rung fails on the machine first.",
    });
    expect(
      within(await screen.findByRole("list", { name: "Linked Library items" })).getByRole("link", {
        name: "How a hole becomes a tunnel",
      }),
    ).toBeVisible();
  });
});
