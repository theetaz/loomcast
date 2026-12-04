import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { renderApp } from "./support/render";

function setup(status: "active" | "archived" = "active") {
  const workspace = mockWorkspace({ name: "Rust in 60 seconds", slug: "rust", status });
  return createMockDb({ signedIn: true, workspaces: [workspace] });
}

const header = () => screen.getByRole("heading", { name: "Library", level: 1 }).closest("header");

describe("library header", () => {
  it("titles the page Library, says what it holds and has no tabs", async () => {
    renderApp("/w/rust/library", setup());
    await screen.findByRole("heading", { name: "Library", level: 1 });
    expect(header()).toHaveTextContent(
      "Everything this workspace posts: videos, carousels, photos, stories and text.",
    );
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    for (const name of ["All videos", "Production", "Skills & tools"]) {
      expect(screen.queryByRole("tab", { name })).not.toBeInTheDocument();
    }
  });

  it("names the Library in the breadcrumbs and the document title", async () => {
    renderApp("/w/rust/library", setup());
    const trail = await screen.findByRole("navigation", { name: "Breadcrumb" });
    await waitFor(() =>
      expect(within(trail).getAllByRole("listitem").at(-1)).toHaveTextContent("Library"),
    );
    await waitFor(() => expect(document.title).toMatch(/^Library · Rust in 60 seconds/));
  });

  it("offers New post and New idea in an active workspace", async () => {
    renderApp("/w/rust/library", setup());
    await screen.findByRole("heading", { name: "Library", level: 1 });
    expect(within(header() as HTMLElement).getByRole("button", { name: "New post" })).toBeVisible();
    expect(within(header() as HTMLElement).getByRole("button", { name: "New idea" })).toBeVisible();
  });

  it("leaves the actions out of an archived workspace", async () => {
    renderApp("/w/rust/library", setup("archived"));
    await screen.findByRole("heading", { name: "Library", level: 1 });
    expect(screen.queryByRole("button", { name: "New post" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New idea" })).not.toBeInTheDocument();
  });

  it("titles the Production board Production, without the Library's tabs", async () => {
    renderApp("/w/rust/production", setup());
    await screen.findByRole("heading", { name: "Production", level: 1 });
    expect(screen.queryByRole("tablist", { name: "Videos sections" })).not.toBeInTheDocument();
    await waitFor(() => expect(document.title).toMatch(/^Production · Rust in 60 seconds/));
  });

  it("titles the skills report Skills & tools, without the Library's tabs", async () => {
    renderApp("/w/rust/skills", setup());
    await screen.findByRole("heading", { name: "Skills & tools", level: 1 });
    expect(screen.queryByRole("tablist", { name: "Videos sections" })).not.toBeInTheDocument();
  });
});
