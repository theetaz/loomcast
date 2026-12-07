import type { StudioArtifactDetail, StudioStageReview } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { publish } from "@/mocks/db";
import { recordRequests } from "./support/kb";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const TRANSCRIPT_ID = "e6829304-b5c6-47e8-93f4-000000000101";
const FRAME_ID = "e6829304-b5c6-47e8-93f4-000000000001";
const STORYBOARD_ID = "c5718293-a4b5-46d7-8e3f-5a6b7c8d9e01";
const BROKEN_ID = "c5718293-a4b5-46d7-8e3f-5a6b7c8d9e02";
const REVIEW_ID = "d6829304-b5c6-47e8-93f4-5a6b7c8d9e01";

const STORYBOARD = {
  version: 1,
  title: "Tunnel boring, beat by beat",
  aspect: "9:16",
  totalSeconds: 12,
  beats: [
    {
      id: "b1",
      t0: 0,
      t1: 4.5,
      vo: "If you dig a hole sideways, you have a cave.",
      caption: "A CAVE",
      shot: "Shovel bites into a hillside",
      camera: "Low angle, 24mm, slow push in",
      environment: "Dusty hill at noon",
      fx: "Dirt thud",
      refImageArtifactId: FRAME_ID,
      sketchImageArtifactId: "c5718293-a4b5-46d7-8e3f-5a6b7c8d9eee",
    },
    { id: "b2", t0: 4.5, t1: 12, vo: "But the roof falls in.", shot: "Roof collapses" },
  ],
};

function dataArtifact(id: string, title: string, text: string): StudioArtifactDetail {
  return {
    id,
    studioProjectId: ids.tunnel,
    runId: ids.decodeDone,
    sourceId: null,
    kind: "data",
    role: "storyboard",
    title,
    hasText: true,
    textBytes: text.length,
    asset: null,
    origin: "agent",
    pinned: false,
    position: id === STORYBOARD_ID ? 0 : 1,
    createdBy: { kind: "agent", userId: null, label: "Claude Code" },
    createdAt: new Date().toISOString(),
    text,
  };
}

function review(overrides: Partial<StudioStageReview> = {}): StudioStageReview {
  return {
    id: REVIEW_ID,
    studioProjectId: ids.tunnel,
    stage: "script",
    round: 2,
    state: "requested",
    summary: "Script v3 and the storyboard. **Check the hook.**",
    artifactIds: [TRANSCRIPT_ID, STORYBOARD_ID],
    requestedBy: { kind: "agent", userId: null, label: "Claude Code" },
    requestedAt: new Date().toISOString(),
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    ...overrides,
  };
}

const EARLIER = review({
  id: "d6829304-b5c6-47e8-93f4-5a6b7c8d9e00",
  round: 1,
  state: "changes_requested",
  decidedBy: { kind: "user", userId: null, label: "Nipun" },
  decidedAt: new Date(Date.now() - 3_600_000).toISOString(),
  requestedAt: new Date(Date.now() - 7_200_000).toISOString(),
  decisionNote: "The hook is too slow.",
});

async function open(options: { reviews?: StudioStageReview[]; path?: string; stream?: boolean }) {
  const setup = studioSetup();
  setup.studio.artifacts.push(
    dataArtifact(STORYBOARD_ID, "Storyboard v1", JSON.stringify(STORYBOARD)),
    dataArtifact(BROKEN_ID, "Storyboard draft", JSON.stringify({ version: 1, beats: "soon" })),
  );
  setup.studio.reviews = options.reviews ?? [review(), EARLIER];
  const stream = fakeStream(setup.db);
  const view = renderApp(options.path ?? projectPath(ids.tunnel), setup.db, [], {
    createEventSource: options.stream ? stream.factory : null,
  });
  await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
  return { ...setup, ...view, stream };
}

const reviewCard = () => screen.getByRole("region", { name: "Needs your review: Script" });

describe("stage reviews", () => {
  it("opens on the stage that waits for the owner, marked on the map and in the banner", async () => {
    const { user, router } = await open({});
    const map = screen.getByRole("tablist", { name: "Stages" });
    const script = within(map).getByRole("tab", { name: /^Script, .*needs your review$/ });
    expect(script).toHaveAttribute("data-review", "requested");
    expect(script).toHaveAttribute("data-state", "review");
    expect(script).toHaveAttribute("aria-selected", "true");
    expect(within(map).getByRole("tab", { name: /^Voice, / })).not.toHaveAttribute("data-review");
    expect(reviewCard()).toBeInTheDocument();

    // The banner lists it and opens it from another stage.
    await user.click(within(map).getByRole("tab", { name: "Idea, Done" }));
    expect(
      screen.queryByRole("region", { name: "Needs your review: Script" }),
    ).not.toBeInTheDocument();
    const banner = screen.getByRole("region", { name: "Waiting for your review" });
    await user.click(within(banner).getByRole("button", { name: /Script/ }));
    expect(router.state.location.search).toMatchObject({ stage: "script" });
    expect(await screen.findByRole("region", { name: "Needs your review: Script" })).toBeVisible();
  });

  it("shows the review card with the summary, the outputs and the earlier rounds", async () => {
    const { user } = await open({});
    const card = reviewCard();
    expect(within(card).getByText("Check the hook.").tagName).toBe("STRONG");
    expect(within(card).getByText(/Round 2/)).toBeInTheDocument();
    expect(within(card).getByText(/Asked by Claude Code/)).toBeInTheDocument();

    await user.click(within(card).getByText("Earlier rounds (1)"));
    expect(within(card).getByText("The hook is too slow.")).toBeVisible();

    await user.click(within(card).getByRole("button", { name: /Transcript/ }));
    const dialog = await screen.findByRole("dialog", { name: "Transcript" });
    expect(await within(dialog).findByText(/If you dig a hole sideways/)).toBeInTheDocument();
  });

  it("approves: the stage is done and the card goes", async () => {
    const { user } = await open({});
    const requests = recordRequests();
    await user.click(within(reviewCard()).getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Needs your review: Script" }),
      ).not.toBeInTheDocument(),
    );
    expect(requests.find((request) => request.method === "POST")).toMatchObject({
      path: `/api/studio/reviews/${REVIEW_ID}/approve`,
      body: {},
    });
    const map = screen.getByRole("tablist", { name: "Stages" });
    await waitFor(() =>
      expect(within(map).getByRole("tab", { name: "Script, Done" })).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("region", { name: "Waiting for your review" }),
    ).not.toBeInTheDocument();
  });

  it("asks for changes only with a note, and shows the decision on the stage", async () => {
    const { user } = await open({});
    const requests = recordRequests();
    await user.click(within(reviewCard()).getByRole("button", { name: "Request changes" }));
    await user.click(within(reviewCard()).getByRole("button", { name: "Send changes" }));
    expect(within(reviewCard()).getByRole("alert")).toHaveTextContent("Say what should change");
    expect(requests).toHaveLength(0);

    await user.type(
      within(reviewCard()).getByRole("textbox", { name: "What should change?" }),
      "Cut beat 2.",
    );
    await user.click(within(reviewCard()).getByRole("button", { name: "Send changes" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Needs your review: Script" }),
      ).not.toBeInTheDocument(),
    );
    expect(requests.find((request) => request.method === "POST")).toMatchObject({
      path: `/api/studio/reviews/${REVIEW_ID}/request-changes`,
      body: { note: "Cut beat 2." },
    });

    const map = screen.getByRole("tablist", { name: "Stages" });
    await waitFor(() =>
      expect(within(map).getByRole("tab", { name: "Script, Active" })).toBeInTheDocument(),
    );
    const header = screen.getByRole("region", { name: "Script stage" });
    const latest = header.querySelector("[data-slot=stage-review-latest]");
    expect(latest).toHaveTextContent("Changes requested · round 2");
    expect(latest).toHaveTextContent(": Cut beat 2.");
  });

  it("shows a review asked for while the page is open, over the live stream", async () => {
    const { db, studio, user } = await open({ reviews: [], stream: true });
    expect(
      screen.queryByRole("region", { name: "Needs your review: Script" }),
    ).not.toBeInTheDocument();
    const asked = review({ round: 1 });
    studio.reviews = [asked];
    publish(db, {
      type: "studio.review.updated",
      payload: { workspaceId: studio.projects[0]?.workspaceId ?? "", review: asked },
    });
    // The page stays on the stage it was on; the banner says what waits.
    const banner = await screen.findByRole("region", { name: "Waiting for your review" });
    await user.click(within(banner).getByRole("button", { name: /Script/ }));
    expect(
      await screen.findByRole("region", { name: "Needs your review: Script" }),
    ).toBeInTheDocument();
  });

  it("opens a listed storyboard large, beat by beat with its stills", async () => {
    const { user } = await open({});
    await user.click(within(reviewCard()).getByRole("button", { name: /Storyboard v1/ }));
    const dialog = await screen.findByRole("dialog", { name: "Tunnel boring, beat by beat" });
    expect(within(dialog).getByText("2 beats · 12 s · 9:16")).toBeInTheDocument();
    const beats = within(dialog).getByRole("list", { name: "Beats" });
    const first = within(beats).getByRole("listitem", { name: "Beat 1" });
    expect(within(first).getByText("If you dig a hole sideways, you have a cave.")).toBeVisible();
    expect(within(first).getByText("A CAVE")).toBeVisible();
    expect(within(first).getByText("Low angle, 24mm, slow push in")).toBeVisible();
    expect(within(first).getByText("Dusty hill at noon")).toBeVisible();
    expect(await within(first).findByRole("img", { name: "Reference: Frame 1" })).toBeVisible();
    // The sketch names an artifact the project does not have.
    expect(within(first).getByText("Not found")).toBeVisible();
    const second = within(beats).getByRole("listitem", { name: "Beat 2" });
    expect(within(second).getByText("No still yet")).toBeVisible();
    expect(within(second).queryByText("Camera")).not.toBeInTheDocument();
    const timeline = within(dialog).getByRole("list", { name: "Beats on the timeline" });
    expect(
      within(timeline)
        .getAllByRole("button")
        .map((button) => button.ariaLabel),
    ).toEqual(["Beat 1, 0:00.0 to 0:04.5", "Beat 2, 0:04.5 to 0:12.0"]);
  });

  it("draws a storyboard among the outputs, and falls back to JSON when it does not parse", async () => {
    const { user } = await open({
      reviews: [],
      path: `${projectPath(ids.tunnel)}?artifact=${STORYBOARD_ID}`,
    });
    const outputs = screen.getByRole("region", { name: "Outputs" });
    const storyboard = await within(outputs).findByRole("region", { name: "Storyboard" });
    expect(within(storyboard).getByRole("list", { name: "Beats" })).toBeInTheDocument();
    await user.click(within(storyboard).getByRole("button", { name: "Open storyboard" }));
    expect(
      await screen.findByRole("dialog", { name: "Tunnel boring, beat by beat" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(within(outputs).getByRole("button", { name: "Storyboard draft" }));
    expect(await within(outputs).findByRole("region", { name: "Data" })).toBeInTheDocument();
    expect(within(outputs).queryByRole("region", { name: "Storyboard" })).not.toBeInTheDocument();
  });
});
