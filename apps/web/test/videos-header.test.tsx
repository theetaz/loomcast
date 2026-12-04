import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { currentPath, renderApp } from "./support/render";

function setup(status: "active" | "archived" = "active") {
  const workspace = mockWorkspace({ name: "Rust in 60 seconds", slug: "rust", status });
  return createMockDb({ signedIn: true, workspaces: [workspace] });
}

const header = () => screen.getByRole("heading", { name: "Videos", level: 1 }).closest("header");

describe("videos header", () => {
  it("opens All videos, Production and Skills & tools as tabs under one title", async () => {
    const { user, router } = renderApp("/w/rust/library", setup());
    await screen.findByRole("heading", { name: "Videos", level: 1 });
    const tabs = screen.getByRole("tablist", { name: "Videos sections" });
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["All videos", "Production", "Skills & tools"]);
    expect(within(tabs).getByRole("tab", { name: "All videos" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(header()).toHaveTextContent(
      "Every video and post in this workspace, from first idea to published.",
    );

    await user.click(within(tabs).getByRole("tab", { name: "Production" }));
    await waitFor(() => expect(currentPath(router)).toBe("/w/rust/production"));
    await waitFor(() =>
      expect(header()).toHaveTextContent(
        "Where each video is in the making, step by step, as its producer reports it.",
      ),
    );

    await user.click(screen.getByRole("tab", { name: "Skills & tools" }));
    await waitFor(() => expect(currentPath(router)).toBe("/w/rust/skills"));
    await waitFor(() =>
      expect(header()).toHaveTextContent(
        "The skills and tools this workspace's videos were made with, as their producers report them.",
      ),
    );
    expect(screen.getByRole("tab", { name: "Skills & tools" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.click(screen.getByRole("tab", { name: "All videos" }));
    await waitFor(() => expect(currentPath(router)).toBe("/w/rust/library"));
  });

  it("keeps New post and New idea on every tab of an active workspace", async () => {
    renderApp("/w/rust/production", setup());
    await screen.findByRole("heading", { name: "Videos", level: 1 });
    expect(screen.getByRole("button", { name: "New post" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New idea" })).toBeInTheDocument();
  });

  it("leaves the actions out of an archived workspace", async () => {
    renderApp("/w/rust/skills", setup("archived"));
    await screen.findByRole("heading", { name: "Videos", level: 1 });
    expect(screen.queryByRole("button", { name: "New post" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New idea" })).not.toBeInTheDocument();
  });

  it("names the open tab in the breadcrumbs and the document title", async () => {
    renderApp("/w/rust/production", setup());
    const trail = await screen.findByRole("navigation", { name: "Breadcrumb" });
    await waitFor(() =>
      expect(within(trail).getAllByRole("listitem").at(-1)).toHaveTextContent("Production"),
    );
    await waitFor(() => expect(document.title).toMatch(/^Production · Rust in 60 seconds/));
  });
});
