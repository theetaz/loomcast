import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockStudioRun } from "@/mocks/studio";
import { recordRequests } from "./support/kb";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

async function openTunnel(db: ReturnType<typeof studioSetup>["db"]) {
  const view = renderApp(projectPath(ids.tunnel), db);
  await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
  return view;
}

const sourcesCard = () => screen.getByRole("region", { name: /^Sources/ });

describe("studio project sources", () => {
  it("lists each source with its facts and runs", async () => {
    const { db } = studioSetup();
    await openTunnel(db);
    const reel = within(sourcesCard()).getByRole("listitem", { name: "@mildly.elsewhere" });
    expect(
      within(reel).getByText("instagram.com/reel/DAbcTunnel1 · 1:11 · 182 words"),
    ).toBeInTheDocument();
    expect(
      within(reel)
        .getByRole("list", { name: "Runs on @mildly.elsewhere" })
        .querySelectorAll("[data-run-id]"),
    ).toHaveLength(3);
    // Download runs on links only.
    expect(within(reel).getByRole("button", { name: "Download @mildly.elsewhere" })).toBeVisible();
    const upload = within(sourcesCard()).getByRole("listitem", { name: "site-footage.mp4" });
    expect(
      within(upload).queryByRole("button", { name: "Download site-footage.mp4" }),
    ).not.toBeInTheDocument();
    expect(within(upload).getByRole("button", { name: "Analyse site-footage.mp4" })).toBeVisible();
  });

  it("refuses a link that is not a public post and adds one that is", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    await user.click(within(sourcesCard()).getByRole("button", { name: "Link" }));
    const box = within(sourcesCard()).getByRole("textbox", { name: "Post link" });
    await user.type(box, "https://example.com/watch?v=1{Enter}");
    expect(within(sourcesCard()).getByRole("alert")).toHaveTextContent(
      "Use a public https link to an Instagram, Facebook, Threads, TikTok, YouTube or X post.",
    );
    expect(requests.some((request) => request.path.endsWith("/sources"))).toBe(false);

    await user.clear(box);
    await user.type(box, "https://www.tiktok.com/@maker/video/7311111111111111111{Enter}");
    expect(
      await within(sourcesCard()).findByRole("listitem", {
        name: "tiktok.com/@maker/video/7311111111111111111",
      }),
    ).toBeInTheDocument();
    expect(studio.sources.filter((source) => source.studioProjectId === ids.tunnel)).toHaveLength(
      3,
    );
    expect(studio.runs.filter((run) => run.studioProjectId === ids.tunnel)).toHaveLength(4);
  });

  it("starts Analyse on a source, with the eye review after it", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    await user.click(
      within(sourcesCard()).getByRole("button", { name: "Analyse site-footage.mp4" }),
    );
    await waitFor(() =>
      expect(requests.find((request) => request.path.endsWith("/runs"))?.body).toEqual({
        tool: "cm.analyze",
        sourceId: ids.tunnelUpload,
        clientRequestId: expect.any(String),
        followUps: ["review"],
      }),
    );
    const upload = within(sourcesCard()).getByRole("listitem", { name: "site-footage.mp4" });
    await waitFor(() =>
      expect(
        within(upload)
          .getByRole("list", { name: "Runs on site-footage.mp4" })
          .querySelectorAll("[data-run-id]"),
      ).toHaveLength(2),
    );
    expect(studio.runs[0]?.status).toBe("queued");
  });

  it("keeps the active run when the same tool is asked for again", async () => {
    const { db, studio } = studioSetup();
    const { user } = await openTunnel(db);
    const before = studio.runs.length;
    // An analysis of the reel is already running.
    await user.click(
      within(sourcesCard()).getByRole("button", { name: "Analyse @mildly.elsewhere" }),
    );
    expect(
      await screen.findByText("Analyse is already queued or running on this source."),
    ).toBeVisible();
    expect(studio.runs).toHaveLength(before);
  });

  it("runs a tool with options from the source's menu", async () => {
    const { db } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    await user.click(
      within(sourcesCard()).getByRole("button", { name: "More for @mildly.elsewhere" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Decode with options…" }));
    const dialog = await screen.findByRole("dialog", { name: "Decode with options" });
    await user.click(within(dialog).getByLabelText("Decode again even when the outputs exist."));
    await user.type(within(dialog).getByLabelText("Most frames to sample."), "40");
    await user.click(within(dialog).getByRole("button", { name: "Decode" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(requests.find((request) => request.path.endsWith("/runs"))?.body).toEqual({
      tool: "cm.decode",
      sourceId: ids.tunnelReel,
      args: { force: true, maxFrames: 40 },
      clientRequestId: expect.any(String),
    });
  });

  it("uploads a file as a source and removes a source", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    const file = new File([new Uint8Array([1, 2, 3, 4])], "tbm-reference.mp4", {
      type: "video/mp4",
    });
    await user.upload(screen.getByLabelText("Upload a source file"), file);
    expect(
      await within(sourcesCard()).findByRole("listitem", { name: "tbm-reference.mp4" }),
    ).toBeInTheDocument();
    const createUpload = requests.find((request) => request.path === "/api/assets/uploads");
    expect(createUpload?.body).toMatchObject({ kind: "reference_media", mime: "video/mp4" });
    const added = studio.sources.find((source) => source.title === "tbm-reference.mp4");
    expect(added?.kind).toBe("upload");

    await user.click(
      within(sourcesCard()).getByRole("button", { name: "More for site-footage.mp4" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await waitFor(() =>
      expect(
        within(sourcesCard()).queryByRole("listitem", { name: "site-footage.mp4" }),
      ).not.toBeInTheDocument(),
    );
    // Its queued decode stays, without a source.
    expect(
      within(sourcesCard()).getByRole("listitem", { name: "Runs without a source" }),
    ).toBeInTheDocument();
  });
});

const runRow = (id: string) => {
  const row = document.querySelector<HTMLElement>(`[data-run-id="${id}"]`);
  if (!row) throw new Error(`No row for run ${id}`);
  return row;
};

describe("studio project runs", () => {
  it("says why a queued run waits, with and without a studio agent", async () => {
    const online = studioSetup();
    const first = await openTunnel(online.db);
    await waitFor(() =>
      expect(
        within(runRow(ids.decodeQueued)).getByText("Waiting for a free studio Mac."),
      ).toBeVisible(),
    );
    first.unmount();

    const offline = studioSetup({ devices: [] });
    await openTunnel(offline.db);
    const row = runRow(ids.decodeQueued);
    expect(
      await within(row).findByText(/No studio Mac is online\. It starts when one connects\./),
    ).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "Devices" })).toHaveAttribute(
      "href",
      "/settings/devices",
    );
  });

  it("shows a running tool's progress, follows it live and cancels it", async () => {
    const { db, workspace, studio } = studioSetup();
    const stream = fakeStream(db);
    const { user } = renderApp(projectPath(ids.tunnel), db, [], {
      createEventSource: stream.factory,
    });
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    const row = runRow(ids.analyzeRunning);
    expect(within(row).getByRole("progressbar", { name: "cm analyze progress" })).toBeVisible();
    expect(within(row).getByText("breakdown 62%")).toBeVisible();

    const running = studio.runs.find((run) => run.id === ids.analyzeRunning);
    stream.latest().emit({
      type: "studio.run.updated",
      payload: {
        run: mockStudioRun({
          ...(running ?? {}),
          id: ids.analyzeRunning,
          studioProjectId: ids.tunnel,
          workspaceId: workspace.id,
          tool: "cm.analyze",
          status: "running",
          progress: { phase: "report", fraction: 0.8 },
        }),
      },
    });
    expect(await within(runRow(ids.analyzeRunning)).findByText("report 80%")).toBeVisible();

    await user.click(
      within(runRow(ids.analyzeRunning)).getByRole("button", { name: "Cancel cm analyze" }),
    );
    expect(await within(runRow(ids.analyzeRunning)).findByText("Cancelled")).toBeVisible();
    expect(studio.runs.find((run) => run.id === ids.analyzeRunning)?.status).toBe("cancelled");
  });

  it("shows the phase when a tool gives no fraction", async () => {
    const { db } = studioSetup();
    renderApp(projectPath(ids.b2, "research"), db);
    await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
    const row = runRow(ids.decodePhase);
    expect(within(row).getByText("transcribe 2/5")).toBeVisible();
    expect(within(row).queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("shows a finished run's outputs, a failure's reason and log, and runs again", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    expect(within(runRow(ids.decodeDone)).getByText("4 outputs")).toBeVisible();
    expect(within(runRow(ids.decodeDone)).getByText("1m 0s")).toBeVisible();

    const failed = runRow(ids.downloadFailed);
    expect(
      within(failed).getByText("This post needs a login. Loomcast never uses your accounts."),
    ).toBeVisible();
    await user.click(within(failed).getByRole("button", { name: "Details" }));
    expect(await within(failed).findByLabelText("Last lines of the log")).toHaveTextContent(
      "cm: download failed: login_required",
    );
    await user.click(within(failed).getByRole("button", { name: "Run again" }));
    await waitFor(() =>
      expect(requests.find((request) => request.path.endsWith("/runs"))?.body).toEqual({
        tool: "cm.download",
        sourceId: ids.tunnelReel,
        stage: "research",
      }),
    );
    expect(studio.runs[0]?.tool).toBe("cm.download");
  });

  it("offers Run again on a cancelled run and tags a recorded one", async () => {
    const { db } = studioSetup();
    const first = renderApp(projectPath(ids.b2, "research"), db);
    await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
    const cancelled = runRow(ids.decodeCancelled);
    expect(within(cancelled).getByText("Cancelled")).toBeVisible();
    expect(within(cancelled).getByRole("button", { name: "Run again" })).toBeVisible();
    first.unmount();

    renderApp(projectPath(ids.gears, "research"), db);
    await screen.findByRole("heading", { level: 1, name: "Why gears have odd teeth" });
    expect(within(runRow(ids.analyzeRecorded)).getByText("recorded · Claude Code")).toBeVisible();
  });
});
