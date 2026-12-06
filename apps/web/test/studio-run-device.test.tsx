import { STUDIO_WAIT_REASONS } from "@loomcast/contracts";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { buildActivity } from "@/features/studio-projects/activity";
import { formatTimeOfDay, waitedLongForMac, waitView } from "@/features/studio-projects/run-words";
import { studioProjectDetail } from "@/mocks/studio";
import { MOCK_MAC_MINI, mockWaitingRuns, studioRunsSeed } from "@/mocks/studio-runs";
import { setMockCapacity } from "@/mocks/studio-runs-handlers";
import { recordRequests } from "./support/kb";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const runRow = (id: string) => {
  const row = document.querySelector<HTMLElement>(`[data-run-id="${id}"]`);
  if (!row) throw new Error(`No row for run ${id}`);
  return row;
};

const reason = (id: string) => runRow(id).querySelector("[data-slot=wait-reason]");

/** The B-2 project with one queued run per wait reason and two Macs, one of them busy. */
async function openWaiting() {
  const setup = studioSetup();
  const seed = studioRunsSeed(setup.workspace.id);
  setup.studio.runs.push(...Object.values(seed.waiting), seed.review);
  setMockCapacity(setup.db, seed.capacity.two);
  const view = renderApp(projectPath(ids.b2, "research"), setup.db);
  await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
  // The Macs' load arrives after the project.
  await waitFor(() =>
    expect(reason(seed.waiting.busy.id)).toHaveTextContent(
      "Both Macs are busy. 2 runs ahead of this one.",
    ),
  );
  return { ...setup, ...view, seed };
}

describe("why a queued run waits", () => {
  it("words every wait reason as section 3a does", async () => {
    const { seed } = await openWaiting();
    const { waiting } = seed;
    expect(reason(waiting.no_agent.id)).toHaveTextContent(
      "No studio Mac is online. It starts when one connects. Devices",
    );
    expect(
      within(runRow(waiting.no_agent.id)).getByRole("link", { name: "Devices" }),
    ).toHaveAttribute("href", "/settings/devices");
    expect(reason(waiting.no_capable_agent.id)).toHaveTextContent(
      "A studio Mac is online but cannot run cm. It starts when a Mac with cm connects.",
    );
    expect(reason(waiting.device_offline.id)).toHaveTextContent(
      "Waits for Mac mini, which holds this analysis. It is offline.",
    );
    expect(reason(waiting.device_busy.id)).toHaveTextContent("Waits for Mac mini (1 run ahead).");
    const retryAt = waiting.backoff.wait?.retryAt ?? "";
    expect(reason(waiting.backoff.id)).toHaveTextContent(
      `TikTok asked us to slow down. Tries again at ${formatTimeOfDay(retryAt)} (attempt 2 of 3).`,
    );
    // An eye review names itself, not its tool id.
    expect(within(runRow(waiting.device_busy.id)).getByText("Eye review")).toBeVisible();
  });

  it("sends a backed-off run to the queue at once with Try now", async () => {
    const { seed, user, studio } = await openWaiting();
    const row = runRow(seed.waiting.backoff.id);
    await user.click(within(row).getByRole("button", { name: "Try now" }));
    await waitFor(() =>
      expect(reason(seed.waiting.backoff.id)).toHaveTextContent("Both Macs are busy. It is next."),
    );
    expect(studio.runs.find((run) => run.id === seed.waiting.backoff.id)?.wait?.reason).toBe(
      "busy",
    );
  });

  it("analyses again on any Mac when the review's Mac is offline", async () => {
    const requests = recordRequests();
    const { seed, user } = await openWaiting();
    await user.click(
      within(runRow(seed.waiting.device_offline.id)).getByRole("button", {
        name: "Analyse again on any Mac",
      }),
    );
    await waitFor(() =>
      expect(requests.find((request) => request.path.endsWith("/runs"))?.body).toMatchObject({
        tool: "cm.analyze",
        sourceId: ids.b2Reel,
        followUps: ["review"],
      }),
    );
  });

  it("makes Analyse again first once a review has waited a day for its Mac", () => {
    const now = Date.now();
    const runs = mockWaitingRuns("w", now);
    const view = waitView(runs.device_offline, {
      agentOnline: true,
      onlineMacs: 1,
      platform: null,
    });
    expect(view.action).toBe("analyse_again");
    expect(waitedLongForMac(runs.device_offline, now)).toBe(false);
    expect(waitedLongForMac(runs.device_offline, now + 25 * 60 * 60_000)).toBe(true);
    expect(waitedLongForMac(runs.device_busy, now + 25 * 60 * 60_000)).toBe(false);
    expect(
      STUDIO_WAIT_REASONS.map(
        (key) =>
          waitView(runs[key], {
            agentOnline: true,
            onlineMacs: 1,
            platform: null,
          }).tone,
      ),
    ).toEqual(["amber", "amber", "spinner", "amber", "spinner", "clock"]);
  });

  it("falls back to the agents' status when the server gives no reason", () => {
    const run = { ...mockWaitingRuns("w").no_agent, wait: null };
    const context = { onlineMacs: 1, platform: null };
    expect(waitView(run, { ...context, agentOnline: true }).text).toBe(
      "Waiting for a free studio Mac.",
    );
    expect(waitView(run, { ...context, agentOnline: false }).text).toBe(
      "No studio Mac is online. It starts when one connects.",
    );
  });
});

describe("the device chip", () => {
  it("names the Mac of a running run, with its versions in a tooltip", async () => {
    const { seed } = await openWaiting();
    const chip = runRow(seed.review.id).querySelector<HTMLElement>("[data-slot=device-chip]");
    expect(chip).toHaveTextContent("Mac mini");
    act(() => chip?.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Mac mini · agent 0.4.0 · cm 0.20.0",
    );
  });

  it("follows the capacity live and leaves a recorded run without a chip", async () => {
    const { db, workspace, studio } = studioSetup();
    const seed = studioRunsSeed(workspace.id);
    studio.runs.push(seed.review);
    const stream = fakeStream(db);
    const first = renderApp(projectPath(ids.b2, "research"), db, [], {
      createEventSource: stream.factory,
    });
    await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
    const chip = () => runRow(seed.review.id).querySelector<HTMLElement>("[data-slot=device-chip]");
    expect(chip()).toHaveTextContent(MOCK_MAC_MINI.name);
    stream.latest().emit({
      type: "devices.capacity.changed",
      payload: {
        capacity: {
          ...seed.capacity.one,
          devices: seed.capacity.one.devices.map((device) => ({ ...device, online: false })),
        },
      },
    });
    await waitFor(() => expect(chip()).not.toHaveAttribute("data-online"));
    first.unmount();

    renderApp(projectPath(ids.gears, "research"), db);
    await screen.findByRole("heading", { level: 1, name: "Why gears have odd teeth" });
    expect(
      runRow(ids.analyzeRecorded).querySelector("[data-slot=device-chip]"),
    ).not.toBeInTheDocument();
  });

  it("names the Mac that ran a run in the activity", () => {
    const { workspace, studio } = studioSetup();
    const seed = studioRunsSeed(workspace.id);
    studio.runs.push(seed.reviewDone);
    const detail = studioProjectDetail(studio, ids.b2);
    if (!detail) throw new Error("No project");
    const finished = buildActivity({ ...detail, items: [] }).find(
      (entry) => entry.id === `run:${seed.reviewDone.id}:finished`,
    );
    expect(finished).toMatchObject({ by: "Mac mini" });
    expect(finished?.text).toMatch(/^Eye review finished/);
  });
});
