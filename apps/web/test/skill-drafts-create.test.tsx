import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  defaultLearnFrom,
  draftNameProblem,
  pickAnalysisRun,
  suggestedDraftName,
} from "@/features/skill-drafts/create";
import { newSkillDraftHref } from "@/features/skill-drafts/format";
import { mockStudioRun, STUDIO_MOCK_IDS } from "@/mocks/studio";
import { mockScriptArtifacts } from "@/mocks/studio-runs";
import { recordRequests } from "./support/kb";
import { currentPath, renderApp } from "./support/render";
import { draftsPath, skillDraftsSetup } from "./support/skill-drafts";

const ids = STUDIO_MOCK_IDS;

function setupWithScripts(options: { empty?: boolean } = {}) {
  const setup = skillDraftsSetup(options);
  setup.studio.artifacts.push(...mockScriptArtifacts());
  return setup;
}

function projectDetail(studio: ReturnType<typeof setupWithScripts>["studio"], projectId: string) {
  return {
    sources: studio.sources.filter((source) => source.studioProjectId === projectId),
    runs: studio.runs.filter((run) => run.studioProjectId === projectId),
    artifacts: studio.artifacts.filter((artifact) => artifact.studioProjectId === projectId),
  };
}

describe("create a skill draft: defaults", () => {
  it("picks the named analysis, else the newest one checked by eye, else the newest", () => {
    const { studio, workspace } = setupWithScripts();
    const detail = projectDetail(studio, ids.b2);
    expect(pickAnalysisRun(detail)?.id).toBe(ids.analyzeDone);
    expect(pickAnalysisRun(detail, ids.analyzeDone)?.id).toBe(ids.analyzeDone);
    // A running or another project's run is not an analysis to learn from.
    expect(pickAnalysisRun(detail, ids.decodePhase)?.id).toBe(ids.analyzeDone);

    const review = mockStudioRun({
      id: "0f0f0f0f-0000-4000-8000-000000000001",
      studioProjectId: ids.b2,
      workspaceId: workspace.id,
      kind: "review",
      tool: "studio.review",
      status: "succeeded",
      createdAt: "2020-01-01T00:00:00.000Z",
      finishedAt: "2020-01-01T00:01:00.000Z",
    });
    expect(pickAnalysisRun({ runs: [...detail.runs, review] })?.id).toBe(review.id);
    expect(pickAnalysisRun({ runs: [] })).toBeNull();
  });

  it("ticks the analysis's main outputs, the final script and nothing else", () => {
    const { studio } = setupWithScripts();
    const detail = projectDetail(studio, ids.b2);
    const chosen = defaultLearnFrom(detail, pickAnalysisRun(detail));
    const roles = chosen.map((id) => detail.artifacts.find((artifact) => artifact.id === id)?.role);
    expect(roles).toEqual([
      "analysis.workflow",
      "analysis.video",
      "analysis.script",
      "analysis.storyboard",
      "script.final",
    ]);
    expect(suggestedDraftName("unfolded", detail, pickAnalysisRun(detail))).toBe(
      "unfolded-mildly-elsewhere-style",
    );
  });

  it("keeps names to the rule, free of open drafts and of other workspaces' skills", () => {
    const context = {
      workspaceSlug: "unfolded",
      publishedNames: new Set(["build-ladder", "unfolded-hole-ladder-style"]),
      openDraftNames: new Set(["unfolded-gears-style"]),
    };
    expect(draftNameProblem("unfolded-new-style", context)).toBeNull();
    // This workspace's own skill: publishing gives it a new version.
    expect(draftNameProblem("unfolded-hole-ladder-style", context)).toBeNull();
    expect(draftNameProblem("build-ladder", context)).toBe(
      'A published skill has this name. Start it with "unfolded-".',
    );
    expect(draftNameProblem("unfolded-gears-style", context)).toBe(
      "A draft with this name is open already.",
    );
    expect(draftNameProblem("Unfolded Style", context)).toMatch(/lowercase letters/);
    expect(draftNameProblem("", context)).toBe("Name the skill.");
  });

  it("builds the address the project page links to", () => {
    expect(newSkillDraftHref("unfolded", ids.b2)).toBe(`${draftsPath}?project=${ids.b2}`);
    expect(newSkillDraftHref("unfolded", ids.b2, ids.analyzeDone)).toBe(
      `${draftsPath}?project=${ids.b2}&run=${ids.analyzeDone}`,
    );
  });
});

describe("create a skill draft: the dialog", () => {
  it("prefills from the project, creates the draft and opens it while the agent drafts", async () => {
    const { db } = setupWithScripts({ empty: true });
    const requests = recordRequests();
    const { user, router } = renderApp(newSkillDraftHref("unfolded", ids.b2, ids.analyzeDone), db);
    const dialog = await screen.findByRole("dialog", { name: "Create a skill from this analysis" });
    expect(await within(dialog).findByRole("radio", { name: "Script" })).toBeChecked();
    const name = await within(dialog).findByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("unfolded-mildly-elsewhere-style");
    const list = within(dialog).getByRole("list", { name: "Artifacts to learn from" });
    const ticked = within(list)
      .getAllByRole("checkbox")
      .filter((box) => box.getAttribute("aria-checked") === "true");
    expect(ticked).toHaveLength(5);
    expect(within(dialog).getByText("5 of 20")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("radio", { name: "Both" }));
    await user.click(within(list).getByRole("checkbox", { name: /VIDEO\.md/ }));
    await user.type(
      within(dialog).getByRole("textbox", { name: /Notes for the author/ }),
      "Hooks are questions.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Create draft" }));

    await waitFor(() =>
      expect(currentPath(router)).toMatch(/\/studio\/skills\/drafts\/[0-9a-f-]{36}$/),
    );
    const post = requests.find((request) => request.method === "POST");
    expect(post?.body).toMatchObject({
      name: "unfolded-mildly-elsewhere-style",
      studioProjectId: ids.b2,
      makes: "both",
      instruction: "Hooks are questions.",
    });
    expect(
      (post?.body as { sourceArtifactIds?: string[] } | undefined)?.sourceArtifactIds,
    ).toHaveLength(4);
    expect(
      await screen.findByRole("heading", { level: 1, name: "unfolded-mildly-elsewhere-style" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Drafting").length).toBeGreaterThan(0);
  });

  it("refuses a name an open draft holds, and closes back to the list", async () => {
    const { db } = setupWithScripts();
    const requests = recordRequests();
    const { user, router } = renderApp(newSkillDraftHref("unfolded", ids.b2), db);
    const dialog = await screen.findByRole("dialog", { name: "Create a skill from this analysis" });
    const name = await within(dialog).findByRole("textbox", { name: "Name" });
    await user.click(within(dialog).getByRole("button", { name: "Create draft" }));
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("A draft with this name is open already.");
    expect(requests.some((request) => request.method === "POST")).toBe(false);

    await user.clear(name);
    await user.type(name, "scriptwriting");
    expect(name).toHaveAccessibleDescription(
      'A published skill has this name. Start it with "unfolded-".',
    );

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(currentPath(router)).toBe(draftsPath));
  });
});
