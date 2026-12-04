import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RUNS_ON_MAC } from "@/features/studio-projects/PipelineTab";
import { stageRunnable } from "@/features/studio-projects/skill-runs";
import { studioRunsSeed } from "@/mocks/studio-runs";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";
import { WRITERS } from "./support/studio-skills";

/** The tunnel project's pipeline: idea, research, script, voice and visuals have skills. */
async function openPipeline(options: { activeScriptRun?: boolean } = {}) {
  const setup = studioSetup();
  setup.db.skillCatalog = WRITERS;
  if (options.activeScriptRun) {
    const run = studioRunsSeed(setup.workspace.id).skill;
    setup.studio.runs.push({
      ...run,
      studioProjectId: ids.tunnel,
      status: "running",
      finishedAt: null,
    });
  }
  const view = renderApp(`${projectPath(ids.tunnel)}?tab=pipeline`, setup.db);
  await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
  const table = await screen.findByRole("table", { name: "Pipeline" });
  // The catalogue decides which stages run.
  await within(table).findByRole("button", { name: "Run Idea" });
  return { ...setup, ...view, table };
}

describe("Run on the Pipeline tab", () => {
  it("runs a stage whose skill writes text, with the stage's skill", async () => {
    const requests = recordRequests();
    const { table, user, studio } = await openPipeline();
    const idea = within(table).getByRole("row", { name: "Idea" });
    await user.click(within(idea).getByRole("button", { name: "Run Idea" }));
    const dialog = await screen.findByRole("dialog", { name: "Run Idea" });
    expect(within(dialog).getByRole("combobox", { name: "Skill" })).toHaveTextContent(
      "ideate-content",
    );
    await user.click(within(dialog).getByRole("button", { name: "Run" }));
    await waitFor(() =>
      expect(requests.find((request) => request.path.endsWith("/skill-runs"))?.body).toMatchObject({
        purpose: "stage",
        stage: "idea",
        skill: { name: "ideate-content", version: null },
      }),
    );
    expect(await within(idea).findByText("ideate-content queued")).toBeVisible();
    expect(within(idea).queryByRole("button", { name: "Run Idea" })).not.toBeInTheDocument();
    expect(studio.runs.find((run) => run.kind === "skill")?.stage).toBe("idea");
  });

  it("opens Write a script for the Script stage", async () => {
    const { table, user } = await openPipeline();
    const script = within(table).getByRole("row", { name: "Script" });
    await user.click(within(script).getByRole("button", { name: "Run Script" }));
    const dialog = await screen.findByRole("dialog", { name: "Write a script" });
    expect(within(dialog).getByRole("combobox", { name: "Skill" })).toHaveTextContent(
      "build-ladder",
    );
  });

  it("says a stage that makes no text runs on the Mac, and a stage with no skill has no Run", async () => {
    const { table } = await openPipeline();
    const voice = within(table).getByRole("row", { name: "Voice" });
    const run = within(voice).getByRole("button", { name: "Run Voice" });
    expect(run).toHaveAttribute("aria-disabled", "true");
    act(() => run.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent(RUNS_ON_MAC);
    const render = within(table).getByRole("row", { name: "Render" });
    expect(within(render).queryByRole("button", { name: "Run Render" })).not.toBeInTheDocument();
  });

  it("shows the stage's run under way instead of Run", async () => {
    const { table } = await openPipeline({ activeScriptRun: true });
    const script = within(table).getByRole("row", { name: "Script" });
    expect(within(script).getByText("build-ladder running on Mac mini")).toBeVisible();
    expect(within(script).queryByRole("button", { name: "Run Script" })).not.toBeInTheDocument();
  });

  it("runs only a stage whose skill is known to write text", () => {
    expect(stageRunnable({ name: "build-ladder", version: null }, WRITERS)).toBe(true);
    expect(stageRunnable({ name: "voiceover", version: 4 }, WRITERS)).toBe(false);
    expect(stageRunnable({ name: "unknown", version: null }, WRITERS)).toBe(false);
    expect(stageRunnable(null, WRITERS)).toBe(false);
  });
});
