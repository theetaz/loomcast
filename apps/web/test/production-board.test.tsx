import {
  type ContentProgress,
  completeSteps,
  type ProgressStepKey,
  progressStage,
} from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockContentItem } from "@/mocks/content";
import { createMockDb, mockWorkspace, publish } from "@/mocks/db";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";

const at = "2026-11-24T10:00:00.000Z";
const NOTE = "The hook runs long. Open on the falling toast, then cut to the table.";

function setup() {
  const workspace = mockWorkspace({ name: "Unfolded", slug: "unfolded" });
  const sentBack = mockContentItem({
    workspaceId: workspace.id,
    title: "Toast really does land butter-side down",
    state: "script",
  });
  const ready = mockContentItem({
    workspaceId: workspace.id,
    title: "How a QR code works",
    state: "review",
  });
  const done = (keys: ProgressStepKey[]) =>
    completeSteps(
      keys.map((key) => ({
        key,
        status: "done" as const,
        skill: null,
        tool: null,
        startedAt: null,
        finishedAt: at,
        note: null,
        error: null,
      })),
    );
  const reported = (itemId: string, title: string): ContentProgress => {
    const steps = done(["idea", "research", "script", "voice", "visuals", "render", "checks"]);
    return {
      itemId,
      workspaceId: workspace.id,
      title,
      itemState: "review",
      source: "content-machine",
      path: `brands/unfolded/content/${itemId.slice(0, 8)}`,
      style: "explainer",
      steps,
      checks: [],
      previewAssetId: null,
      revision: 3,
      inferred: false,
      ...progressStage(steps),
      changesRequested: null,
      reportedAt: at,
      updatedAt: at,
    };
  };
  const progress = [
    {
      ...reported(sentBack.item.id, sentBack.item.title),
      itemState: "script" as const,
      stage: "script" as const,
      health: "idle" as const,
      changesRequested: {
        reviewId: "00000000-0000-4000-8000-0000000000aa",
        comment: NOTE,
        requestedAt: at,
      },
    },
    reported(ready.item.id, ready.item.title),
  ];
  const db = createMockDb({
    signedIn: true,
    workspaces: [workspace],
    contentItems: [sentBack.item, ready.item],
    contentVersions: [...sentBack.versions, ...ready.versions],
    progress,
  });
  return { db, sentBack: sentBack.item, ready: ready.item };
}

const column = (name: string) => screen.getByRole("listitem", { name: new RegExp(`^${name}, `) });

describe("production board after a request for changes", () => {
  it("shows the sent-back video under Script with the note and the old steps dimmed", async () => {
    const { db, sentBack, ready } = setup();
    renderApp("/w/unfolded/production", db);
    await screen.findByRole("region", { name: "Production board" });

    const script = within(column("Script"));
    const card = script.getByRole("link", { name: sentBack.title }).closest("li") as HTMLElement;
    expect(within(card).getByText("Changes requested")).toBeInTheDocument();
    const note = within(card).getByText(NOTE);
    expect(note).toHaveAttribute("title", NOTE);
    expect(note).toHaveClass("line-clamp-2");
    expect(within(card).getByText("Steps as last reported, before the request")).toHaveClass(
      "sr-only",
    );
    expect(card).toHaveClass("ring-warning/50");

    // The other video stays where its report puts it.
    expect(within(column("Checks")).getByRole("link", { name: ready.title })).toBeInTheDocument();
    expect(within(column("Checks")).queryByText("Changes requested")).not.toBeInTheDocument();
  });

  it("points out the card named by `focus` and takes the param out of the address", async () => {
    const { db, sentBack } = setup();
    const { router } = renderApp(`/w/unfolded/production?focus=${sentBack.id}`, db);
    const link = await screen.findByRole("link", { name: sentBack.title });
    const card = link.closest("[data-item-id]") as HTMLElement;
    await waitFor(() => expect(card).toHaveAttribute("data-focused", "true"));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("focus"));
    expect(card).toHaveAttribute("data-focused", "true");
  });

  it("points out a video on Videos filtered to Script", async () => {
    const { db, sentBack } = setup();
    const { router } = renderApp(`/w/unfolded/library?states=script&focus=${sentBack.id}`, db);
    const link = await screen.findByRole("link", { name: sentBack.title });
    const row = link.closest("[data-item-id]") as HTMLElement;
    await waitFor(() => expect(row).toHaveAttribute("data-focused", "true"));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("focus"));
    expect(router.state.location.search).toMatchObject({ states: "script" });
  });

  it("does nothing for a video that is not on the page", async () => {
    const { db } = setup();
    const missing = "00000000-0000-4000-8000-0000000000ff";
    renderApp(`/w/unfolded/production?focus=${missing}`, db);
    await screen.findByRole("region", { name: "Production board" });
    expect(document.querySelector("[data-focused]")).toBeNull();
  });

  it("reads the board again when a sent-back video leaves the script without a report", async () => {
    const { db, sentBack } = setup();
    const stream = fakeStream(db);
    renderApp("/w/unfolded/production", db, [], { createEventSource: stream.factory });
    await within(await screen.findByRole("region", { name: "Production board" })).findByText(
      "Changes requested",
    );

    // What the API answers once the item moved on: the report's own stage again.
    const entry = db.progress?.[0];
    if (!entry || !db.progress) throw new Error("no progress");
    db.progress[0] = {
      ...entry,
      itemState: "voice",
      changesRequested: null,
      ...progressStage(entry.steps),
    };
    const item = db.contentItems.find((candidate) => candidate.id === sentBack.id);
    if (!item) throw new Error("no item");
    item.state = "voice";
    publish(db, { type: "content.item.updated", payload: { item } });

    await waitFor(() =>
      expect(
        within(column("Checks")).getByRole("link", { name: sentBack.title }),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText("Changes requested")).not.toBeInTheDocument();
  });
});
