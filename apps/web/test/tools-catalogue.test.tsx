import type { ToolCatalogTool } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { commandForHash, groupCommands, readCommand } from "@/features/tools/catalog";
import { LAST_SCOPE_KEY } from "@/features/workspace/home";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { MOCK_TOOL_CATALOG, mockToolCatalogResponse } from "@/mocks/tools";
import { currentPath, renderApp } from "./support/render";

function setup() {
  const unfolded = mockWorkspace({ name: "Unfolded", slug: "unfolded" });
  const db = createMockDb({ signedIn: true, workspaces: [unfolded] });
  return { db, unfolded };
}

const groupTitles = () =>
  [...document.querySelectorAll("[data-tool-group]")].map((group) =>
    group.getAttribute("data-tool-group"),
  );

describe("tools catalogue logic", () => {
  const catalog = mockToolCatalogResponse().catalog;
  if (catalog === null) throw new Error("the mock catalogue is missing");

  it("reads the usage line and the workspace's use in either shape", () => {
    const old = catalog.tools.find((tool) => tool.id === "cm.say") as ToolCatalogTool;
    expect(readCommand(old).used).toEqual({ items: 18, lastUsedAt: "2026-12-02T08:30:00.000Z" });
    const served = {
      ...old,
      usage: "cm say [text] | --file | --lines",
      used: { items: 2, lastUsedAt: null },
    } as unknown as ToolCatalogTool;
    expect(readCommand(served)).toMatchObject({
      usageLine: "cm say [text] | --file | --lines",
      used: { items: 2, lastUsedAt: null },
    });
  });

  it("keeps the headings of groups with a match, and finds old and new anchors", () => {
    expect(groupCommands(catalog, { q: "", usedHere: false }).map((g) => g.group.id)).toEqual([
      "download",
      "analyze",
      "research",
      "audio",
      "reels",
      "publish",
      "brands",
      "system",
    ]);
    const found = groupCommands(catalog, { q: "loudness", usedHere: false });
    expect(found.map((g) => [g.group.id, g.commands.map((c) => c.id)])).toEqual([
      ["reels", ["cm.reel.check"]],
    ]);
    expect(
      groupCommands(catalog, { q: "", usedHere: true }).flatMap((g) => g.commands.map((c) => c.id)),
    ).toEqual(["cm.analyze", "cm.say", "cm.reel.check"]);
    expect(commandForHash(catalog.tools, "tool-cm.say")).toBe("cm.say");
    expect(commandForHash(catalog.tools, "#tool-cm-reel-check")).toBe("cm.reel.check");
    expect(commandForHash(catalog.tools, "tool-nope")).toBeNull();
    expect(commandForHash(catalog.tools, "workspace-recipes")).toBeNull();
  });
});

describe("tools catalogue", () => {
  it("lists every group and command, with planned ones marked and this workspace's use", async () => {
    const { db } = setup();
    renderApp("/w/unfolded/studio/tools", db);
    const download = await screen.findByRole("region", { name: "Download & decode" });
    expect(groupTitles()).toEqual(MOCK_TOOL_CATALOG.groups.map((group) => group.id));
    const planned = download.querySelector('[data-tool="cm.library.show"]') as HTMLElement;
    expect(planned).toHaveAttribute("data-planned", "true");
    expect(within(planned).getByText("Planned")).toBeInTheDocument();
    const say = document.getElementById("tool-cm.say") as HTMLElement;
    expect(say).toHaveTextContent("18 items");
    expect(screen.getByText(/^cm 0\.19\.0 · published/)).toBeInTheDocument();
    const engines = screen.getByRole("list", { name: "Engines & binaries" });
    expect(within(engines).getAllByRole("listitem")).toHaveLength(
      MOCK_TOOL_CATALOG.dependencies.length,
    );
    expect(engines.querySelector('[data-engine="ffmpeg"]')).toHaveTextContent(
      "Needed by cm download · cm decode · cm analyze",
    );
  });

  it("keeps the headings of matching groups while searching", async () => {
    const { db } = setup();
    const { user } = renderApp("/w/unfolded/studio/tools", db);
    await screen.findByRole("region", { name: "Download & decode" });
    await user.type(screen.getByRole("searchbox", { name: "Search commands" }), "checks");
    await waitFor(() => expect(groupTitles()).toEqual(["reels", "system"]));
    await user.clear(screen.getByRole("searchbox", { name: "Search commands" }));
    await user.click(screen.getByRole("button", { name: "Used here" }));
    await waitFor(() => expect(groupTitles()).toEqual(["analyze", "audio", "reels"]));
  });

  it("expands a row to its flags, subcommands, outputs and needs", async () => {
    const { db } = setup();
    const { user } = renderApp("/w/unfolded/studio/tools", db);
    const row = await waitFor(() => {
      const found = document.getElementById("tool-cm.analyze");
      if (!found) throw new Error("no row yet");
      return found;
    });
    const toggle = row.querySelector('[aria-controls="tool-cm.analyze-details"]') as HTMLElement;
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const details = document.getElementById("tool-cm.analyze-details") as HTMLElement;
    expect(details).toBeVisible();
    expect(within(details).getByText("--no-ocr")).toBeInTheDocument();
    expect(within(details).getByText("cm analyze review <item-dir>")).toBeInTheDocument();
    expect(within(details).getByText("analysis/workflow.md")).toBeInTheDocument();
    expect(
      within(details).getByText("ffmpeg / ffprobe · mlx-whisper · rea-video"),
    ).toBeInTheDocument();
  });

  it("opens the row a link points at, also an old Skills & tools anchor", async () => {
    const { db } = setup();
    renderApp("/w/unfolded/studio/tools#tool-cm-reel-check", db);
    await waitFor(() =>
      expect(
        document
          .getElementById("tool-cm.reel.check")
          ?.querySelector('[aria-controls="tool-cm.reel.check-details"]'),
      ).toHaveAttribute("aria-expanded", "true"),
    );
  });

  it("says how to publish the catalogue when there is none", async () => {
    const { db } = setup();
    db.toolCatalog = null;
    renderApp("/w/unfolded/studio/tools", db);
    expect(await screen.findByText("No tool catalogue yet")).toBeInTheDocument();
    expect(screen.getByText("cm tools sync --yes")).toBeInTheDocument();
  });

  it("lists the catalogue without usage on All workspaces, and in the workspace otherwise", async () => {
    window.localStorage.setItem(LAST_SCOPE_KEY, "all");
    const { db } = setup();
    const first = renderApp("/tools", db);
    await screen.findByRole("region", { name: "Download & decode" });
    expect(screen.queryByRole("columnheader", { name: "Used" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Used here" })).not.toBeInTheDocument();
    expect(currentPath(first.router)).toBe("/tools");
    first.unmount();

    window.localStorage.setItem(LAST_SCOPE_KEY, "workspace");
    const second = renderApp("/tools#tool-cm.say", db);
    await screen.findByRole("region", { name: "Download & decode" });
    expect(currentPath(second.router)).toBe("/w/unfolded/studio/tools#tool-cm.say");
  });
});
