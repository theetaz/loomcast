import { STUDIO_SCRIPT_DRAFT_ROLE, type StudioProjectDetail } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { studioKeys } from "@/features/studio-projects/queries";
import type { MockDb } from "@/mocks/db";
import { studioRunsSeed } from "@/mocks/studio-runs";
import { recordRequests } from "./support/kb";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";
import { WRITERS } from "./support/studio-skills";

const scriptCard = () => screen.getByRole("region", { name: "Script" });
const byline = () => scriptCard().querySelector("[data-slot=script-byline]");

async function openB2(options: { scripts?: boolean; stream?: boolean } = {}) {
  const setup = studioSetup();
  const seed = studioRunsSeed(setup.workspace.id);
  setup.db.skillCatalog = WRITERS;
  if (options.scripts !== false) {
    setup.studio.artifacts.push(...seed.scripts);
    setup.studio.runs.push(seed.skill);
  }
  const stream = fakeStream(setup.db);
  const view = renderApp(projectPath(ids.b2, "script"), setup.db, [], {
    createEventSource: options.stream ? stream.factory : null,
  });
  await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
  return { ...setup, ...view, seed, stream };
}

function addDraft(db: MockDb, studio: ReturnType<typeof studioSetup>["studio"], title: string) {
  const artifact = {
    id: "c5718293-a4b5-46d7-8e3f-5a6b7c8d9eff",
    studioProjectId: ids.b2,
    runId: null,
    sourceId: null,
    kind: "document" as const,
    role: STUDIO_SCRIPT_DRAFT_ROLE,
    title,
    hasText: true,
    textBytes: 4,
    asset: null,
    origin: "agent" as const,
    pinned: false,
    position: 3,
    createdBy: { kind: "agent" as const, userId: null, label: "Claude Code" },
    createdAt: new Date().toISOString(),
    text: "v4 from Chat",
  };
  studio.artifacts.push(artifact);
  return { db, artifact };
}

describe("the Script card", () => {
  it("shows on the Script stage, before the project's notes, and nowhere else", async () => {
    const { unmount } = await openB2({ scripts: false });
    const view = document.querySelector<HTMLElement>("[data-slot=stage-view]");
    expect(view).toHaveAttribute("data-stage", "script");
    expect(within(view as HTMLElement).getByRole("region", { name: "Script" })).toBe(scriptCard());
    expect(within(scriptCard()).getByText(/No script yet/)).toBeVisible();
    const content = document.querySelector("[data-slot=tabs-content]");
    expect(content?.lastElementChild).toHaveAccessibleName(/^Notes & files/);
    unmount();

    const { db } = studioSetup();
    renderApp(projectPath(ids.tunnel), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    expect(screen.queryByRole("region", { name: "Script" })).not.toBeInTheDocument();
  });

  it("shows the newest version with who wrote it, and every version to pick", async () => {
    const { user } = await openB2();
    expect(
      await within(scriptCard()).findByRole("region", { name: "Script v3" }),
    ).toHaveTextContent("Do you know how a hole becomes a tunnel?");
    expect(byline()).toHaveTextContent("by build-ladder v7 · Mac mini · asked in Chat");
    // Versions live here, not among the project's files.
    const files = screen.getByRole("region", { name: /^Notes & files/ });
    expect(within(files).queryByRole("listitem", { name: /Script v/ })).not.toBeInTheDocument();
    expect(within(scriptCard()).getByText("Final")).toBeVisible();
    expect(within(scriptCard()).getByRole("button", { name: "Mark as final" })).toBeDisabled();

    await user.click(within(scriptCard()).getByRole("combobox", { name: "Script version" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "v1",
      "v2",
      "v3",
      "Script v3 (final)",
    ]);
    await user.click(screen.getByRole("option", { name: "v2" }));
    expect(byline()).toHaveTextContent("edited by Nipun");
    expect(within(scriptCard()).getByRole("button", { name: "Mark as final" })).toBeEnabled();
  });

  it("marks a version final", async () => {
    const requests = recordRequests();
    const { user, studio, seed } = await openB2();
    await user.click(within(scriptCard()).getByRole("combobox", { name: "Script version" }));
    await user.click(await screen.findByRole("option", { name: "v2" }));
    await user.click(within(scriptCard()).getByRole("button", { name: "Mark as final" }));
    await waitFor(() =>
      expect(
        requests.some(
          (request) => request.path === `/api/studio/artifacts/${seed.scripts[1]?.id}/final`,
        ),
      ).toBe(true),
    );
    expect(studio.artifacts.some((artifact) => artifact.title === "Script v2 (final)")).toBe(true);
    expect(
      studio.projects
        .find((project) => project.id === ids.b2)
        ?.pipeline.find((stage) => stage.key === "script")?.status,
    ).toBe("done");
  });

  it("saves an edit as the next version, never over the one it came from", async () => {
    const requests = recordRequests();
    const { user, seed } = await openB2();
    await within(scriptCard()).findByRole("region", { name: "Script v3" });
    await user.click(within(scriptCard()).getByRole("button", { name: "Edit" }));
    const box = within(scriptCard()).getByRole("textbox", { name: "Edit Script v3" });
    await user.clear(box);
    await user.type(box, "01  What is the simplest tunnel?");
    await user.click(within(scriptCard()).getByRole("button", { name: "Save version" }));
    await waitFor(() =>
      expect(requests.find((request) => request.path.endsWith("/artifacts/text"))?.body).toEqual({
        role: "script.draft",
        title: "Script v4",
        text: "01  What is the simplest tunnel?",
        basedOn: seed.scripts[2]?.id,
      }),
    );
    expect(
      await within(scriptCard()).findByRole("region", { name: "Script v4" }),
    ).toHaveTextContent("01 What is the simplest tunnel?");
    expect(byline()).toHaveTextContent("edited by");
  });

  it("warns when a newer version arrived while editing, then saves after it", async () => {
    const requests = recordRequests();
    const { user, db, studio, stream, queryClient } = await openB2({ stream: true });
    await within(scriptCard()).findByRole("region", { name: "Script v3" });
    await user.click(within(scriptCard()).getByRole("button", { name: "Edit" }));
    await user.type(within(scriptCard()).getByRole("textbox", { name: "Edit Script v3" }), "!");

    const { artifact } = addDraft(db, studio, "Script v4");
    stream.latest().emit({
      type: "studio.artifact.changed",
      payload: {
        workspaceId: artifact.studioProjectId,
        studioProjectId: ids.b2,
        artifactId: artifact.id,
      },
    });
    // The project reads again and learns of v4 while the edit stays open.
    await waitFor(() =>
      expect(
        queryClient
          .getQueryData<StudioProjectDetail>(studioKeys.detail(ids.b2))
          ?.artifacts.some((entry) => entry.id === artifact.id),
      ).toBe(true),
    );
    await user.click(within(scriptCard()).getByRole("button", { name: "Save version" }));
    expect(within(scriptCard()).getByRole("alert")).toHaveTextContent(
      "Script v4 was saved while you edited. Yours becomes the next version; nothing is overwritten.",
    );
    expect(requests.some((request) => request.path.endsWith("/artifacts/text"))).toBe(false);
    await user.click(within(scriptCard()).getByRole("button", { name: "Save as v5" }));
    await waitFor(() =>
      expect(
        requests.find((request) => request.path.endsWith("/artifacts/text"))?.body,
      ).toMatchObject({ title: "Script v5" }),
    );
  });

  it("writes a script with a script skill, reading the analysis by default", async () => {
    const requests = recordRequests();
    const { user, studio } = await openB2({ scripts: false });
    await user.click(within(scriptCard()).getByRole("button", { name: "Write a script" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "build-ladder",
      "reels-scripting",
      "Other skill…",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "build-ladder" }));
    const dialog = await screen.findByRole("dialog", { name: "Write a script" });
    expect(within(dialog).getByRole("combobox", { name: "Skill" })).toHaveTextContent(
      "build-ladder",
    );
    const reads = within(dialog).getByRole("list", { name: "Artifacts it reads" });
    expect(within(reads).getByRole("checkbox", { name: "Remake workflow" })).toBeChecked();
    expect(within(reads).getByRole("checkbox", { name: "VIDEO.md" })).toBeChecked();
    expect(within(reads).getByRole("checkbox", { name: "voiceover.txt" })).toBeChecked();
    expect(within(reads).getByRole("checkbox", { name: "workflow.json" })).not.toBeChecked();
    await user.type(
      within(dialog).getByRole("textbox", { name: "What should change?" }),
      "Make the hook a question.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Write it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const body = requests.find((request) => request.path.endsWith("/skill-runs"))?.body as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      purpose: "stage",
      stage: "script",
      skill: { name: "build-ladder", version: null },
      instruction: "Make the hook a question.",
    });
    expect(body.contextArtifactIds).toHaveLength(3);
    const run = studio.runs.find((entry) => entry.kind === "skill");
    const runs = await within(scriptCard()).findByRole("list", { name: "Script runs" });
    expect(within(runs).getByText("build-ladder")).toBeVisible();
    expect(runs.querySelector(`[data-run-id="${run?.id}"]`)).not.toBeNull();
    // A skill run is not listed with the sources' runs.
    expect(
      screen.queryByRole("listitem", { name: "Runs without a source" }),
    ).not.toBeInTheDocument();
    expect(within(scriptCard()).getByRole("button", { name: "Write a script" })).toBeDisabled();
  });
});
