import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UNCHECKED_LINE } from "@/features/studio-projects/OutputsCard";
import {
  canCheckByEye,
  newSkillDraftHref,
  orderSourceRuns,
} from "@/features/studio-projects/review";
import { mockStudioRun } from "@/mocks/studio";
import { studioRunsSeed } from "@/mocks/studio-runs";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, STUDIO_WORKSPACE_SLUG, studioSetup } from "./support/studio";

const runRow = (id: string) => {
  const row = document.querySelector<HTMLElement>(`[data-run-id="${id}"]`);
  if (!row) throw new Error(`No row for run ${id}`);
  return row;
};

const outputsCard = () => screen.getByRole("region", { name: /^Outputs/ });
const checkedLine = () => outputsCard().querySelector("[data-slot=checked-by-eye]");

async function openB2(extra: (seed: ReturnType<typeof studioRunsSeed>) => unknown[] = () => []) {
  const setup = studioSetup();
  const seed = studioRunsSeed(setup.workspace.id);
  setup.studio.runs.push(...(extra(seed) as typeof setup.studio.runs));
  const view = renderApp(projectPath(ids.b2, "research"), setup.db);
  await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
  return { ...setup, ...view, seed };
}

describe("the run dialog", () => {
  it("checks an analysis by eye afterwards unless told not to", async () => {
    const requests = recordRequests();
    const { user } = await openB2();
    const sources = screen.getByRole("region", { name: /^Sources/ });
    await user.click(within(sources).getByRole("button", { name: "More for @mildly.elsewhere" }));
    await user.click(await screen.findByRole("menuitem", { name: "Analyse with options…" }));
    const dialog = await screen.findByRole("dialog", { name: "Analyse with options" });
    const box = within(dialog).getByRole("checkbox", { name: "Check the shots by eye afterwards" });
    expect(box).toBeChecked();
    await user.click(box);
    await user.click(within(dialog).getByRole("button", { name: "Analyse" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const body = requests.find((request) => request.path.endsWith("/runs"))?.body;
    expect(body).toMatchObject({ tool: "cm.analyze", sourceId: ids.b2Reel });
    expect(body).not.toHaveProperty("followUps");

    await user.click(within(sources).getByRole("button", { name: "More for @mildly.elsewhere" }));
    await user.click(await screen.findByRole("menuitem", { name: "Decode with options…" }));
    const decode = await screen.findByRole("dialog", { name: "Decode with options" });
    expect(
      within(decode).queryByRole("checkbox", { name: "Check the shots by eye afterwards" }),
    ).not.toBeInTheDocument();
  });
});

describe("the eye review of an analysis", () => {
  it("lists a running review under its analysis, counting shots on its Mac", async () => {
    const { seed } = await openB2((runs) => [runs.review]);
    const list = screen.getByRole("list", { name: "Runs on @mildly.elsewhere" });
    const order = Array.from(list.querySelectorAll("[data-run-id]")).map((row) =>
      row.getAttribute("data-run-id"),
    );
    expect(order.indexOf(seed.review.id)).toBe(order.indexOf(ids.analyzeDone) + 1);
    const row = runRow(seed.review.id);
    expect(within(row).getByText("Eye review")).toBeVisible();
    expect(within(row).getByText("shot 6 of 14")).toBeVisible();
    expect(row.querySelector("[data-slot=device-chip]")).toHaveTextContent("Mac mini");
    expect(within(row).getByRole("button", { name: "Cancel Eye review" })).toBeVisible();
    // A review is under way: the analysis offers no second one.
    expect(
      within(runRow(ids.analyzeDone)).queryByRole("button", { name: "Check by eye" }),
    ).not.toBeInTheDocument();
    expect(checkedLine()).toHaveTextContent("Being checked by eye on Mac mini.");
  });

  it("queues a review from the amber line and from the analysis row", async () => {
    const requests = recordRequests();
    const { user, studio } = await openB2();
    expect(checkedLine()).toHaveTextContent(UNCHECKED_LINE);
    expect(
      within(runRow(ids.analyzeDone)).getByRole("button", { name: "Check by eye" }),
    ).toBeVisible();
    await user.click(within(outputsCard()).getByRole("button", { name: "Check by eye" }));
    await waitFor(() =>
      expect(
        requests.some((request) => request.path === `/api/studio/runs/${ids.analyzeDone}/review`),
      ).toBe(true),
    );
    const review = studio.runs.find((run) => run.parentRunId === ids.analyzeDone);
    expect(review?.kind).toBe("review");
    await waitFor(() => expect(checkedLine()).toHaveTextContent("Waiting to be checked by eye."));
    expect(
      within(runRow(ids.analyzeDone)).queryByRole("button", { name: "Check by eye" }),
    ).not.toBeInTheDocument();
  });

  it("replaces the amber line once a review succeeded", async () => {
    const { user, seed } = await openB2((runs) => [runs.reviewDone]);
    // The newest succeeded run is the review: its line shows over its outputs.
    expect(checkedLine()).toHaveTextContent("Checked by eye · 3 of 14 shots changed · Mac mini");
    await user.click(
      within(runRow(ids.analyzeDone)).getByRole("button", { name: "cm analyze, outputs" }),
    );
    expect(checkedLine()).toHaveTextContent("Checked by eye · 3 of 14 shots changed · Mac mini");
    expect(within(outputsCard()).queryByText(UNCHECKED_LINE)).not.toBeInTheDocument();
    expect(runRow(seed.reviewDone.id)).toHaveAttribute("data-status", "succeeded");
  });

  it("links an analysis to a new skill draft", async () => {
    const { user, router } = await openB2();
    await user.click(
      within(outputsCard()).getByRole("button", { name: "Create a skill from this" }),
    );
    await waitFor(() =>
      expect(router.state.location.href).toBe(
        newSkillDraftHref(STUDIO_WORKSPACE_SLUG, ids.b2, ids.analyzeDone),
      ),
    );
  });
});

describe("review rules", () => {
  const workspaceId = "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const analysis = mockStudioRun({
    id: "8a1b2c3d-4e5f-4a6b-8c7d-000000000001",
    studioProjectId: ids.b2,
    workspaceId,
    tool: "cm.analyze",
    status: "succeeded",
    data: { reviewed: false },
    createdAt: "2026-12-01T10:00:00.000Z",
  });
  const review = mockStudioRun({
    id: "8a1b2c3d-4e5f-4a6b-8c7d-000000000002",
    studioProjectId: ids.b2,
    workspaceId,
    kind: "review",
    tool: "studio.review",
    parentRunId: analysis.id,
    status: "failed",
    createdAt: "2026-12-01T10:05:00.000Z",
  });
  const decode = mockStudioRun({
    id: "8a1b2c3d-4e5f-4a6b-8c7d-000000000003",
    studioProjectId: ids.b2,
    workspaceId,
    tool: "cm.decode",
    status: "succeeded",
    createdAt: "2026-12-01T10:10:00.000Z",
  });

  it("orders each review under its analysis", () => {
    expect(orderSourceRuns([analysis, review, decode]).map((run) => run.id)).toEqual([
      decode.id,
      analysis.id,
      review.id,
    ]);
  });

  it("offers Check by eye again after a failed review, never on a recorded or reviewed one", () => {
    expect(canCheckByEye(analysis, [analysis, review])).toBe(true);
    expect(canCheckByEye(analysis, [analysis, { ...review, status: "succeeded" }])).toBe(false);
    expect(canCheckByEye({ ...analysis, executor: "external" }, [])).toBe(false);
    expect(canCheckByEye({ ...analysis, data: { reviewed: true } }, [])).toBe(false);
    expect(canCheckByEye(decode, [])).toBe(false);
  });
});
