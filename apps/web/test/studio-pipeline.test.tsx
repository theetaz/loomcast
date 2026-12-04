import { type ProgressStepKey, routes } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

function skill(index: number, name: string, stages: ProgressStepKey[], tools: string[] = []) {
  return {
    id: `1a2b3c4d-5e6f-4a7b-8c9d-${String(index).padStart(12, "0")}`,
    name,
    kind: stages.length > 1 ? "recipe" : "skill",
    description: `${name} skill`,
    latestVersion: 1,
    checksum: "a".repeat(64),
    updatedAt: "2026-11-01T00:00:00.000Z",
    stages,
    tools,
  };
}

const CATALOGUE = [
  skill(1, "ideate-content", ["idea"], ["cm.research.ideas"]),
  skill(2, "reverse-engineer-post", ["research"], ["cm.analyze", "cm.decode"]),
  skill(3, "build-ladder", ["script"]),
  skill(4, "voiceover", ["voice"], ["cm.say"]),
  skill(5, "anatomy-script", ["script"]),
  skill(6, "unfolded-explainer-reel", ["visuals", "render", "checks"], ["blender", "cm.sfx"]),
];

const skillsList = http.get(`*${routes["skills.list"].path}`, () =>
  HttpResponse.json({ items: CATALOGUE }),
);

async function openPipeline(projectId: string, title: string) {
  const setup = studioSetup();
  const view = renderApp(`${projectPath(projectId)}?tab=pipeline`, setup.db, [skillsList]);
  await screen.findByRole("heading", { level: 1, name: title });
  const table = await screen.findByRole("table", { name: "Pipeline" });
  return { ...setup, ...view, table };
}

describe("studio project pipeline", () => {
  it("lists the ten stages with their skill and the tools it uses", async () => {
    const { table } = await openPipeline(ids.tunnel, "How a hole becomes a tunnel");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getByRole("rowheader").textContent)).toEqual([
      "Idea",
      "Research",
      "Script",
      "Voice",
      "Visuals",
      "Render",
      "Checks",
      "Ready",
      "Scheduled",
      "Published",
    ]);
    const research = within(table).getByRole("row", { name: "Research" });
    expect(within(research).getByRole("combobox", { name: "Research skill" })).toHaveTextContent(
      "reverse-engineer-post v5",
    );
    await waitFor(() =>
      expect(within(research).getByText("cm.analyze, cm.decode")).toBeInTheDocument(),
    );
    expect(
      within(within(table).getByRole("row", { name: "Ready" })).getByText("n/a"),
    ).toBeVisible();
  });

  it("offers the stage's own skills first and assigns one", async () => {
    const { table, user, studio } = await openPipeline(ids.tunnel, "How a hole becomes a tunnel");
    const requests = recordRequests();
    await user.click(
      within(within(table).getByRole("row", { name: "Script" })).getByRole("combobox", {
        name: "Script skill",
      }),
    );
    const options = await screen.findAllByRole("option");
    expect(options.slice(0, 2).map((option) => option.textContent)).toEqual([
      "anatomy-script",
      "build-ladder",
    ]);
    expect(screen.getByText("For Script")).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "anatomy-script" }));
    await waitFor(() =>
      expect(requests.find((request) => request.method === "PUT")?.body).toEqual({
        stages: [{ key: "script", skill: { name: "anatomy-script", version: null } }],
      }),
    );
    expect(
      studio.projects
        .find((project) => project.id === ids.tunnel)
        ?.pipeline.find((stage) => stage.key === "script")?.skill?.name,
    ).toBe("anatomy-script");
  });

  it("applies a recipe to the stages it names only, and skips a stage", async () => {
    const { table, user, studio } = await openPipeline(ids.tunnel, "How a hole becomes a tunnel");
    const requests = recordRequests();
    await user.click(screen.getByRole("button", { name: "Apply a recipe" }));
    await user.click(await screen.findByRole("menuitem", { name: /unfolded-explainer-reel/ }));
    await waitFor(() =>
      expect(requests.find((request) => request.method === "PUT")?.body).toEqual({
        stages: ["visuals", "render", "checks"].map((key) => ({
          key,
          skill: { name: "unfolded-explainer-reel", version: null },
        })),
      }),
    );
    const pipeline = () =>
      studio.projects.find((project) => project.id === ids.tunnel)?.pipeline ?? [];
    await waitFor(() =>
      expect(pipeline().find((stage) => stage.key === "render")?.skill?.name).toBe(
        "unfolded-explainer-reel",
      ),
    );
    // The stages the recipe does not name keep their skills.
    expect(pipeline().find((stage) => stage.key === "script")?.skill?.name).toBe("build-ladder");
    expect(pipeline().find((stage) => stage.key === "ready")?.skill).toBeNull();

    await user.click(
      within(within(table).getByRole("row", { name: "Ready" })).getByRole("button", {
        name: "Skip Ready",
      }),
    );
    await waitFor(() =>
      expect(pipeline().find((stage) => stage.key === "ready")?.status).toBe("skipped"),
    );
  });

  it("locks a reported stage and says who reported it", async () => {
    const { table } = await openPipeline(ids.gears, "Why gears have odd teeth");
    const voice = within(table).getByRole("row", { name: "Voice" });
    expect(within(voice).getByRole("combobox", { name: "Voice status" })).toBeDisabled();
    expect(within(voice).getByText("Reported by content-machine")).toBeVisible();
    expect(within(voice).queryByRole("button", { name: "Skip Voice" })).not.toBeInTheDocument();
  });
});
