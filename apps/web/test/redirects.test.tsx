import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { oldSkillsTarget } from "@/features/skills/scope";
import { LAST_SCOPE_KEY, LAST_WORKSPACE_KEY } from "@/features/workspace/home";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { currentPath, renderApp } from "./support/render";

function db() {
  const unfolded = mockWorkspace({ name: "Unfolded", slug: "unfolded" });
  const maths = mockWorkspace({ name: "Maths is Beautiful", slug: "maths" });
  return { db: createMockDb({ signedIn: true, workspaces: [unfolded, maths] }), unfolded, maths };
}

describe("old skills addresses", () => {
  it("opens the old Skills & tools tab as Studio > Skills", async () => {
    const { router } = renderApp("/w/unfolded/skills", db().db);
    await screen.findByRole("heading", { name: "Skills", level: 1 });
    expect(currentPath(router)).toBe("/w/unfolded/studio/skills");
  });

  it("opens a tool's old anchor on Studio > Tools, keeping the hash", async () => {
    const { router } = renderApp("/w/unfolded/skills#tool-cm.say", db().db);
    await screen.findByRole("heading", { name: "Tools", level: 1 });
    expect(currentPath(router)).toBe("/w/unfolded/studio/tools#tool-cm.say");
    expect(oldSkillsTarget("unfolded", "tool-cm-say")).toBe("/w/unfolded/studio/tools#tool-cm-say");
    expect(oldSkillsTarget("unfolded", "workspace-recipes")).toBe("/w/unfolded/studio/skills");
  });

  it("opens /skills in the workspace the app works in", async () => {
    const { db: mock, maths } = db();
    window.localStorage.setItem(LAST_WORKSPACE_KEY, maths.id);
    window.localStorage.setItem(LAST_SCOPE_KEY, "workspace");
    const { router } = renderApp("/skills", mock);
    await screen.findByRole("heading", { name: "Skills", level: 1 });
    expect(currentPath(router)).toBe("/w/maths/studio/skills");
  });

  it("opens /skills/<name> in the workspace, keeping its version", async () => {
    const { db: mock, maths } = db();
    window.localStorage.setItem(LAST_WORKSPACE_KEY, maths.id);
    const { router } = renderApp("/skills/scriptwriting?version=1", mock);
    expect(await screen.findByText("Version 1 of the steps.")).toBeInTheDocument();
    expect(currentPath(router)).toBe("/w/maths/studio/skills/scriptwriting?version=1");
  });

  it("renders /skills and /skills/<name> in place on All workspaces", async () => {
    window.localStorage.setItem(LAST_SCOPE_KEY, "all");
    const mock = db().db;
    const first = renderApp("/skills", mock);
    await screen.findByRole("heading", { name: "Skills", level: 1 });
    expect(currentPath(first.router)).toBe("/skills");
    first.unmount();

    const second = renderApp("/skills/scriptwriting?version=1", mock);
    expect(await screen.findByText("Version 1 of the steps.")).toBeInTheDocument();
    expect(currentPath(second.router)).toBe("/skills/scriptwriting?version=1");
  });
});

describe("studio addresses", () => {
  it("opens Studio on its Projects", async () => {
    const { router } = renderApp("/w/unfolded/studio", db().db);
    await waitFor(() => expect(router.state.location.pathname).toBe("/w/unfolded/studio/projects"));
  });

  it("keeps opening Review from the old approvals address", async () => {
    const { router } = renderApp("/w/unfolded/approvals", db().db);
    await screen.findByRole("heading", { name: "Review", level: 1 });
    expect(router.state.location.pathname).toBe("/w/unfolded/review");
  });
});
