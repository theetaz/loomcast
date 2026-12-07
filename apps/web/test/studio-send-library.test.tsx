import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { canSendToLibrary, libraryFormats } from "@/features/studio-projects/SendToLibraryDialog";
import { studioRunsSeed } from "@/mocks/studio-runs";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const VIDEO = "Cutter head test render";

/** A write that would schedule or publish: none may be sent from a project. */
const SCHEDULES = /schedul|publish|\/posts\b/;
const scheduling = (requests: { method: string; path: string }[]) =>
  requests.filter((request) => request.method !== "GET" && SCHEDULES.test(request.path));

async function openTunnel(path = projectPath(ids.tunnel)) {
  const setup = studioSetup();
  const view = renderApp(path, setup.db);
  await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
  return { ...setup, ...view };
}

describe("Send to Library", () => {
  it("makes a draft item from a video, links it and opens it, scheduling nothing", async () => {
    const requests = recordRequests();
    const { user, router, studio, db } = await openTunnel();
    const files = screen.getByRole("region", { name: /^Notes & files/ });
    await user.click(within(files).getByRole("button", { name: `More for ${VIDEO}` }));
    await user.click(await screen.findByRole("menuitem", { name: "Send to Library…" }));
    const dialog = await screen.findByRole("dialog", { name: "Send to Library" });
    expect(within(dialog).getByRole("combobox", { name: "Format" })).toHaveTextContent("Reel");
    expect(within(dialog).getByRole("textbox", { name: "Title" })).toHaveValue(VIDEO);
    await user.click(within(dialog).getByRole("button", { name: "Send to Library" }));

    const artifact = studio.artifacts.find((entry) => entry.title === VIDEO);
    await waitFor(() =>
      expect(
        requests.find(
          (request) => request.path === `/api/studio/artifacts/${artifact?.id}/library-item`,
        )?.body,
      ).toEqual({ format: "reel", title: VIDEO }),
    );
    const item = db.contentItems.find((entry) => entry.title === VIDEO);
    expect(item?.format).toBe("reel");
    await waitFor(() => expect(router.state.location.href).toContain(item?.id ?? "missing"));
    expect(studio.projects.find((project) => project.id === ids.tunnel)?.itemIds).toContain(
      item?.id,
    );
    expect(scheduling(requests)).toEqual([]);
  });

  it("picks a video or image from the Outputs tab, with the formats it can be", async () => {
    const { user } = await openTunnel(`${projectPath(ids.tunnel)}?tab=outputs`);
    await user.click(await screen.findByRole("button", { name: "Send to Library…" }));
    const dialog = await screen.findByRole("dialog", { name: "Send to Library" });
    await user.click(within(dialog).getByRole("combobox", { name: "File" }));
    await user.click(await screen.findByRole("option", { name: "Frame 1" }));
    expect(within(dialog).getByRole("textbox", { name: "Title" })).toHaveValue("Frame 1");
    await user.click(within(dialog).getByRole("combobox", { name: "Format" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Photo",
      "Carousel",
      "Story",
    ]);
  });

  it("sends only videos and images with a file", () => {
    const { workspace, studio } = studioSetup();
    const [script] = studioRunsSeed(workspace.id).scripts;
    const video = studio.artifacts.find((entry) => entry.title === VIDEO);
    if (!script || !video) throw new Error("Missing fixtures");
    expect(canSendToLibrary(video)).toBe(true);
    expect(canSendToLibrary({ ...video, asset: null })).toBe(false);
    expect(canSendToLibrary(script)).toBe(false);
    expect(libraryFormats(video)).toEqual(["reel", "video", "story"]);
  });
});

describe("New idea from this script", () => {
  it("starts a Library idea with the script as its pitch, linked to the project", async () => {
    const requests = recordRequests();
    const setup = studioSetup();
    const seed = studioRunsSeed(setup.workspace.id);
    setup.studio.artifacts.push(...seed.scripts);
    const { user } = renderApp(projectPath(ids.b2, "script"), setup.db);
    await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
    const script = screen.getByRole("region", { name: "Script" });
    await within(script).findByRole("region", { name: "Script v3" });
    await user.click(within(script).getByRole("button", { name: "More for Script v3" }));
    await user.click(await screen.findByRole("menuitem", { name: "New idea from this script" }));
    await waitFor(() =>
      expect(requests.find((request) => request.path.endsWith("/content"))?.body).toEqual({
        title: "B-2 Spirit build ladder",
        pitch: seed.scripts[2]?.text,
      }),
    );
    await waitFor(() =>
      expect(requests.some((request) => request.path.includes(`/projects/${ids.b2}/items/`))).toBe(
        true,
      ),
    );
    expect(scheduling(requests)).toEqual([]);
  });
});
