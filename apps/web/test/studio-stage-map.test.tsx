import type { StudioArtifact, StudioProjectDetail, StudioRun } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  artifactStage,
  connectorFilled,
  defaultStage,
  neighbourStage,
  stageArtifacts,
  stageComments,
  stageNodeState,
  stageRuns,
  stagesAwaitingReview,
} from "@/features/studio-projects/stage-map";
import { studioProjectDetail } from "@/mocks/studio";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const original = window.matchMedia;

const stageView = () => {
  const view = document.querySelector<HTMLElement>("[data-slot=stage-view]");
  if (!view) throw new Error("No stage view");
  return view;
};

/** A window at least `lg` wide, where Chat and Discussion share the side column. */
function wideWindow() {
  window.matchMedia = (query: string) =>
    ({
      ...original(query),
      matches: query.includes("min-width: 1024px") || original(query).matches,
    }) as MediaQueryList;
}

function tunnelDetail(): StudioProjectDetail {
  const { studio } = studioSetup();
  const detail = studioProjectDetail(studio, ids.tunnel);
  if (!detail) throw new Error("No tunnel project");
  return { ...detail, items: [] };
}

const artifact = (overrides: Partial<StudioArtifact>): StudioArtifact => {
  const base = tunnelDetail().artifacts[0];
  if (!base) throw new Error("No artifact");
  return { ...base, ...overrides };
};

describe("stage map logic", () => {
  it("reads a node as waiting for review before its status, and fills done connectors", () => {
    expect(stageNodeState({ status: "active" }, { state: "requested" })).toBe("review");
    expect(stageNodeState({ status: "done" }, { state: "approved" })).toBe("done");
    expect(stageNodeState({ status: "pending" }, null)).toBe("pending");
    expect(connectorFilled({ status: "done" })).toBe(true);
    expect(connectorFilled({ status: "skipped" })).toBe(true);
    expect(connectorFilled({ status: "active" })).toBe(false);
  });

  it("files an artifact by its own stage, else its run's, else its role's", () => {
    const runs = [{ id: "r1", stage: "visuals" }] as Pick<StudioRun, "id" | "stage">[];
    expect(artifactStage(artifact({ stage: "voice", role: "script.draft" }), runs)).toBe("voice");
    expect(artifactStage(artifact({ stage: null, role: "script.draft" }), runs)).toBeNull();
    expect(
      artifactStage(artifact({ stage: undefined, role: "decode.frames", runId: "r1" }), runs),
    ).toBe("visuals");
    expect(
      artifactStage(artifact({ stage: undefined, role: "storyboard", runId: null }), runs),
    ).toBe("script");
  });

  it("opens on the linked artifact's stage, else the one awaiting review, else the current", () => {
    const detail = tunnelDetail();
    expect(defaultStage(detail)).toBe("research");
    const review = {
      id: "d6829304-b5c6-47e8-93f4-5a6b7c8d9e01",
      studioProjectId: ids.tunnel,
      stage: "voice" as const,
      round: 1,
      state: "requested" as const,
      summary: "Take 2",
      artifactIds: [],
      requestedBy: { kind: "agent" as const, userId: null, label: "Claude Code" },
      requestedAt: new Date().toISOString(),
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
    };
    const waiting = { ...detail, reviews: [review] };
    expect(stagesAwaitingReview(waiting).map((entry) => entry.stage)).toEqual(["voice"]);
    expect(defaultStage(waiting)).toBe("voice");
    const linked = detail.artifacts.find((entry) => entry.role === "decode.transcript");
    expect(defaultStage(waiting, linked?.id)).toBe(
      artifactStage(linked as StudioArtifact, detail.runs),
    );
  });

  it("lists a stage's outputs, runs and comments, and steps between stages", () => {
    const detail = tunnelDetail();
    const outputs = stageArtifacts(
      {
        ...detail,
        artifacts: [
          artifact({ id: "a1", stage: "script", role: "script.draft" }),
          artifact({ id: "a2", stage: "script", role: "storyboard", pinned: true }),
          artifact({ id: "a3", stage: "voice", role: "voice.take" }),
        ],
      },
      "script",
    );
    expect(outputs.map((entry) => entry.id)).toEqual(["a2"]);
    expect(stageRuns(detail.runs, "research").every((run) => run.stage === "research")).toBe(true);
    expect(stageComments(detail.comments, "research").map((comment) => comment.body)).toEqual([
      "Add a second reference.",
    ]);
    expect(neighbourStage("idea", -1)).toBeNull();
    expect(neighbourStage("idea", 1)).toBe("research");
    expect(neighbourStage("published", 1)).toBeNull();
  });
});

describe("the stage map and stage view", () => {
  afterEach(() => {
    window.matchMedia = original;
  });

  it("moves the selection with the arrow keys, Home and End, as one tab stop", async () => {
    const { db } = studioSetup();
    const { user, router } = renderApp(projectPath(ids.tunnel), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    const map = screen.getByRole("tablist", { name: "Stages" });
    const tabs = within(map).getAllByRole("tab");
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
    const research = within(map).getByRole("tab", { name: "Research, Active" });
    expect(research.tabIndex).toBe(0);

    research.focus();
    await user.keyboard("{ArrowRight}");
    const script = within(map).getByRole("tab", { name: /^Script, / });
    expect(script).toHaveFocus();
    await waitFor(() => expect(script).toHaveAttribute("aria-selected", "true"));
    expect(router.state.location.search).toMatchObject({ stage: "script" });
    await user.keyboard("{End}");
    expect(within(map).getByRole("tab", { name: /^Published, / })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(within(map).getByRole("tab", { name: "Idea, Done" })).toHaveFocus();
    await waitFor(() => expect(stageView()).toHaveAttribute("data-stage", "idea"));
    // Connectors after done stages are filled.
    const connectors = document.querySelectorAll("[data-slot=stage-connector]");
    expect(connectors).toHaveLength(9);
    expect(connectors[0]).toHaveAttribute("data-filled", "true");
  });

  it("shows how the project began on Idea, and travels with Previous and Next", async () => {
    const { db } = studioSetup();
    const { user } = renderApp(projectPath(ids.tunnel, "idea"), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    const origin = screen.getByRole("region", { name: /^How it began/ });
    expect(within(origin).getByText(/Started/)).toBeVisible();
    const sources = within(origin).getByRole("list", { name: "Sources" });
    const link = within(sources).getAllByRole("link")[0];
    expect(link).toHaveAttribute("target", "_blank");
    expect(link?.getAttribute("href")).toMatch(/^https:\/\//);

    const header = screen.getByRole("region", { name: "Idea stage" });
    expect(within(header).getByRole("button", { name: "Previous" })).toBeDisabled();
    await user.click(within(header).getByRole("button", { name: "Next stage: Research" }));
    expect(await screen.findByRole("region", { name: "Research stage" })).toBeVisible();
  });

  it("says what will show on a stage with nothing yet", async () => {
    const { db } = studioSetup();
    renderApp(projectPath(ids.tunnel, "render"), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    const view = stageView();
    expect(within(view).getByText(/Nothing rendered yet/)).toBeVisible();
    expect(view.querySelector("[data-slot=stage-outputs]")).not.toBeInTheDocument();
    expect(view.querySelector("[data-slot=stage-runs]")).not.toBeInTheDocument();
  });

  it("lists the stage's comments and comments on the stage from its header", async () => {
    wideWindow();
    const { db } = studioSetup();
    const { user } = renderApp(projectPath(ids.tunnel, "research"), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    const comments = screen.getByRole("region", { name: /^Comments/ });
    expect(within(comments).getByText("Add a second reference.")).toBeVisible();
    expect(within(comments).getByText("All resolved")).toBeVisible();

    const header = screen.getByRole("region", { name: "Research stage" });
    await user.click(within(header).getByRole("button", { name: "Comment" }));
    const discussion = await screen.findByRole("region", { name: "Discussion" });
    expect(within(discussion).getByText("on Research")).toBeVisible();
    await waitFor(() =>
      expect(within(discussion).getByRole("textbox", { name: "Comment" })).toHaveFocus(),
    );
  });

  it("files a storyboard under Script and draws it there", async () => {
    const { db, studio } = studioSetup();
    const base = studio.artifacts[0];
    if (!base) throw new Error("No artifact");
    studio.artifacts.push({
      ...base,
      id: "c5718293-a4b5-46d7-8e3f-5a6b7c8d9e77",
      runId: null,
      kind: "data",
      role: "storyboard",
      stage: "script",
      title: "Storyboard v2",
      hasText: true,
      textBytes: 10,
      asset: null,
      text: JSON.stringify({ version: 1, beats: [{ id: "b1", t0: 0, t1: 2, vo: "Hi." }] }),
    } as StudioArtifact & { text: string });
    renderApp(projectPath(ids.tunnel, "script"), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    const outputs = document.querySelector<HTMLElement>("[data-slot=stage-outputs]");
    expect(outputs).not.toBeNull();
    expect(
      await within(outputs as HTMLElement).findByRole("region", { name: "Storyboard" }),
    ).toBeVisible();
  });
});
