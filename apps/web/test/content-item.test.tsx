import { routes } from "@loomcast/contracts";
import { act, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockContentItem, mockVersion } from "@/mocks/content";
import { mockAsset } from "@/mocks/content-item";
import { itemSetup, renderItem, startJob } from "./support/content-item";
import { recordRequests } from "./support/kb";

const heading = (title: string) => screen.findByRole("heading", { level: 1, name: title });
/** The page header, where the state pill and the actions are. */
function header(): HTMLElement {
  const title = screen.getByRole("heading", { level: 1 });
  return title.closest("header") as HTMLElement;
}

async function headerPill(label: string) {
  await waitFor(() =>
    expect(
      within(header()).getByText(label, { selector: "[data-slot=status-pill]" }),
    ).toBeVisible(),
  );
}

const actions = () => screen.queryAllByRole("button").map((button) => button.textContent?.trim());

function bodiesOf(requests: ReturnType<typeof recordRequests>, method: string, suffix: string) {
  return requests
    .filter((request) => request.method === method && request.path.endsWith(suffix))
    .map((request) => request.body);
}

/** Opens the header's `⋯` menu and returns its items' names. */
async function menuItems(user: ReturnType<typeof renderItem>["user"]) {
  await user.click(within(header()).getByRole("button", { name: "More actions" }));
  const menu = await screen.findByRole("menu");
  return within(menu)
    .getAllByRole("menuitem")
    .map((entry) => entry.textContent?.trim());
}

describe("item page actions", () => {
  it("offers one set of review actions, with the rest in the menu", async () => {
    const { db, items } = itemSetup();
    const { user } = renderItem(db, items.review.id);
    await heading(items.review.title);
    await headerPill("In review");
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Request changes" })).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "Review" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Produce" })).not.toBeInTheDocument();
    expect(await menuItems(user)).toEqual(["Download video", "Copy link", "Reject…", "Archive…"]);
  });

  it("offers production, not review, for an item being scripted", async () => {
    const { db, items } = itemSetup();
    const requests = recordRequests();
    const { user } = renderItem(db, items.script.id);
    await heading(items.script.title);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(await menuItems(user)).toEqual(["Download video", "Copy link", "Archive…"]);
    expect(screen.getByRole("menuitem", { name: "Download video" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Produce" }));
    await waitFor(() =>
      expect(bodiesOf(requests, "POST", "/actions")).toEqual([
        { action: "produce", through: "review" },
      ]),
    );
    // The job shows in the banner and production can't start twice.
    expect(await screen.findByRole("region", { name: "Production job" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Produce" })).toBeDisabled();
  });

  it("offers Render the video when there is a voice but no render", async () => {
    const { db, items } = itemSetup();
    const item = db.contentItems.find((entry) => entry.id === items.review.id);
    const current = db.contentVersions.find((v) => v.id === items.review.currentVersionId);
    if (!item || !current) throw new Error("setup");
    item.state = "render";
    current.renderAssetId = null;
    const requests = recordRequests();
    const { user } = renderItem(db, items.review.id);
    await heading(items.review.title);
    expect(screen.queryByRole("region", { name: "Video" })).not.toBeInTheDocument();
    expect(await menuItems(user)).toContain("Render the video");
    await user.click(screen.getByRole("menuitem", { name: "Render the video" }));
    await waitFor(() =>
      expect(bodiesOf(requests, "POST", "/actions")).toEqual([{ action: "render" }]),
    );
  });

  it("only restores an archived item and only archives a published one", async () => {
    const { db, items } = itemSetup();
    const first = renderItem(db, items.archived.id);
    await heading(items.archived.title);
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rename" })).not.toBeInTheDocument();
    expect(await menuItems(first.user)).toEqual(["Copy link"]);
    first.unmount();

    const second = renderItem(db, items.published.id);
    await heading(items.published.title);
    for (const name of ["Produce", "Approve", "Restore", "Edit script"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(await menuItems(second.user)).toEqual(["Download video", "Copy link", "Archive…"]);
  });

  it("copies the video's address", async () => {
    const { db, items } = itemSetup();
    const { user } = renderItem(db, items.review.id, "?from=review&tab=script");
    // user-event puts its own clipboard on the navigator; watch what reaches it.
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    await heading(items.review.title);
    await menuItems(user);
    await user.click(screen.getByRole("menuitem", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = new URL(String(writeText.mock.calls[0]?.[0]));
    expect(copied.pathname).toBe(`/w/rust-in-60-seconds/content/${items.review.id}`);
    expect(copied.search).toBe("");
    expect(await screen.findByText("Link copied")).toBeInTheDocument();
  });

  it("keeps Approve off for an item in review without a render, and says why", async () => {
    const { db, items } = itemSetup();
    const current = db.contentVersions.find((v) => v.id === items.review.currentVersionId);
    if (current) current.renderAssetId = null;
    renderItem(db, items.review.id, "?tab=script");
    await heading(items.review.title);
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription("Approving needs a rendered video.");
    expect(screen.queryByRole("region", { name: "Video" })).not.toBeInTheDocument();
  });

  it("approves the current version and offers the way back when it was the last", async () => {
    const { db, items } = itemSetup();
    const requests = recordRequests();
    const { user, router } = renderItem(db, items.review.id, "?tab=script&from=review");
    await heading(items.review.title);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(bodiesOf(requests, "POST", "/reviews")).toEqual([
        { versionId: items.review.currentVersionId, decision: "approve" },
      ]),
    );
    await headerPill("Approved");
    await user.click(await screen.findByRole("button", { name: "Back to Review" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/w/rust-in-60-seconds/review"),
    );
  });

  it("offers the next video in review after approving", async () => {
    const { db, items } = itemSetup();
    const other = mockContentItem({
      workspaceId: items.review.workspaceId,
      seriesId: items.review.seriesId,
      title: "Lifetimes are not timers",
      state: "review",
      versionNo: 1,
    });
    db.contentItems.push(other.item);
    db.contentVersions.push(...other.versions);
    const { user, router } = renderItem(db, items.review.id, "?from=review");
    await heading(items.review.title);
    expect(await screen.findByText(/of 2/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(await screen.findByRole("button", { name: "Next video" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/w/rust-in-60-seconds/content/${other.item.id}`),
    );
    expect(router.state.location.search).toMatchObject({ from: "review" });
  });

  it("asks what should change in a dialog, with the player's time on the chip", async () => {
    const { db, items } = itemSetup();
    const requests = recordRequests();
    const { user } = renderItem(db, items.review.id, "?tab=script");
    await heading(items.review.title);
    const video = within(await screen.findByRole("region", { name: "Video" })).getByLabelText(
      items.review.title,
    );
    await waitFor(() => expect(video.getAttribute("src")).toContain("/mock-media/"));
    await waitFor(() =>
      expect(screen.getByRole("slider", { name: "Seek" })).not.toHaveAttribute("aria-disabled"),
    );
    video.focus();
    await user.keyboard("{Shift>}{ArrowRight}{ArrowRight}{/Shift}");

    await user.click(screen.getByRole("button", { name: "Request changes" }));
    const dialog = await screen.findByRole("dialog", { name: "Request changes" });
    const comment = within(dialog).getByRole("textbox", { name: "What should change?" });
    expect(comment).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Add 0:10" }));
    await user.type(comment, "Open on the error.");
    // Without a rewrite queued, no job hides the banner.
    await user.click(
      within(dialog).getByRole("checkbox", {
        name: "Also ask the studio agent to rewrite the script now",
      }),
    );
    await user.click(comment);
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() =>
      expect(bodiesOf(requests, "POST", "/reviews")).toEqual([
        expect.objectContaining({
          versionId: items.review.currentVersionId,
          decision: "request_changes",
          comment: "[0:10] Open on the error.",
          enqueueRevision: false,
        }),
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await headerPill("Script");
    expect(await screen.findByText(`${items.review.title} is back in Script.`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show on board" })).toBeInTheDocument();
    const banner = await screen.findByRole("region", { name: "Changes requested" });
    expect(banner).toHaveTextContent("[0:10] Open on the error.");
  });

  it("asks before rejecting, and has no single-key shortcuts", async () => {
    const { db, items } = itemSetup();
    const requests = recordRequests();
    const { user } = renderItem(db, items.review.id, "?tab=script");
    await heading(items.review.title);
    await user.keyboard("a");
    await user.keyboard("r");
    expect(bodiesOf(requests, "POST", "/reviews")).toEqual([]);

    await menuItems(user);
    await user.click(screen.getByRole("menuitem", { name: "Reject…" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(bodiesOf(requests, "POST", "/reviews")).toEqual([]);

    await menuItems(user);
    await user.click(screen.getByRole("menuitem", { name: "Reject…" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Reject" }),
    );
    await waitFor(() =>
      expect(bodiesOf(requests, "POST", "/reviews")).toEqual([
        { versionId: items.review.currentVersionId, decision: "reject" },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
  });

  it("clamps a long pitch to two lines with More and Less", async () => {
    const { db, items } = itemSetup();
    const item = db.contentItems.find((entry) => entry.id === items.script.id);
    if (item) item.pitch = "A pitch long enough to need more than two lines. ".repeat(6);
    // jsdom has no layout: the clamped paragraph reports more content than it shows.
    const spy = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains("line-clamp-2") ? 120 : 0;
    });
    const { user } = renderItem(db, items.script.id);
    await heading(items.script.title);
    const more = await screen.findByRole("button", { name: "More" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(more);
    expect(screen.getByRole("button", { name: "Less" })).toHaveAttribute("aria-expanded", "true");
    spy.mockRestore();
  });

  it("shows no More for a pitch that fits", async () => {
    const { db, items } = itemSetup();
    const item = db.contentItems.find((entry) => entry.id === items.script.id);
    if (item) item.pitch = "Short.";
    renderItem(db, items.script.id);
    await heading(items.script.title);
    expect(screen.getByText("Short.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More" })).not.toBeInTheDocument();
  });
});

describe("back link and review stepper", () => {
  it("leads back to where the video was opened from", async () => {
    const { db, items } = itemSetup();
    const cases: [string, string, string][] = [
      ["", "Back to Videos", "/w/rust-in-60-seconds/library"],
      ["?from=review", "Back to Review", "/w/rust-in-60-seconds/review"],
      ["?from=calendar", "Back to Calendar", "/w/rust-in-60-seconds/calendar"],
      ["?from=overview", "Back to Overview", "/w/rust-in-60-seconds"],
      ["?from=bogus", "Back to Videos", "/w/rust-in-60-seconds/library"],
    ];
    for (const [search, name, href] of cases) {
      const view = renderItem(db, items.script.id, search);
      await heading(items.script.title);
      const nav = screen.getByRole("navigation", { name: "Back" });
      expect(within(nav).getByRole("link", { name })).toHaveAttribute("href", href);
      view.unmount();
    }
  });

  it("names a series origin in words for the back link", async () => {
    const { db, items, series } = itemSetup();
    renderItem(db, items.script.id, `?from=series.${series.id}`);
    await heading(items.script.title);
    const back = screen.getByRole("link", { name: "Back to the series" });
    expect(back).toHaveAttribute("href", `/w/rust-in-60-seconds/series/${series.id}`);
    expect(await within(back).findByText(series.name)).toBeInTheDocument();
  });

  it("steps through the review queue keeping where it was opened from", async () => {
    const { db, items } = itemSetup();
    const other = mockContentItem({
      workspaceId: items.review.workspaceId,
      seriesId: items.review.seriesId,
      title: "Lifetimes are not timers",
      state: "review",
      versionNo: 1,
    });
    db.contentItems.push(other.item);
    db.contentVersions.push(...other.versions);
    renderItem(db, items.review.id, "?from=review");
    await heading(items.review.title);
    const nav = await screen.findByRole("navigation", { name: "Review queue" });
    expect(await within(nav).findByText(/of 2/)).toBeInTheDocument();
    const neighbour = within(nav)
      .getAllByRole("link")
      .find((link) => /video in review/.test(link.getAttribute("aria-label") ?? ""));
    expect(neighbour?.getAttribute("href")).toBe(
      `/w/rust-in-60-seconds/content/${other.item.id}?from=review`,
    );
    expect(within(nav).getByRole("link", { name: "Back to Review" })).toBeInTheDocument();
  });
});

describe("phone width", () => {
  withColumnWidth(600);

  it("moves the review actions to a bar at the foot of the screen", async () => {
    const { db, items } = itemSetup();
    renderItem(db, items.review.id);
    await heading(items.review.title);
    const bar = await screen.findByRole("toolbar", { name: "Review actions" });
    expect(within(bar).getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Request changes" })).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "More actions" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);
  });
});

describe("active job", () => {
  it("shows progress from job.activity and cancels the job", async () => {
    const { db, items } = itemSetup();
    const job = startJob(db, items.script.id);
    const requests = recordRequests();
    const { user, stream } = renderItem(db, items.script.id);
    const banner = await screen.findByRole("region", { name: "Production job" });
    expect(within(banner).getByText("Rendering the video")).toBeInTheDocument();
    await waitFor(() => expect(stream.sources.length).toBeGreaterThan(0));
    act(() =>
      stream.latest().emit({
        type: "job.activity",
        payload: { jobId: job.id, kind: "render", summary: "Encoding frames", progress: 0.4 },
      }),
    );
    expect(await within(banner).findByText("Encoding frames")).toBeInTheDocument();
    expect(within(banner).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
    await user.click(within(banner).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(requests.some((r) => r.path === `/api/jobs/${job.id}/cancel`)).toBe(true),
    );
    expect(await within(banner).findByRole("button", { name: "Cancelling…" })).toBeDisabled();
  });
});

describe("script", () => {
  it("shows timestamped segments with the hook and the length against the format", async () => {
    const { db, items } = itemSetup();
    renderItem(db, items.review.id, "?tab=script");
    const segments = await screen.findByRole("list", { name: "Segments" });
    expect(within(segments).getAllByRole("listitem")[0]).toHaveTextContent(
      /^\[00:00\.0–00:0\d\.\d\]/,
    );
    expect(screen.getByText("Hook")).toBeInTheDocument();
    expect(await screen.findByText(/On target \(30–60 s\)/)).toBeInTheDocument();
  });

  it("renders a word diff between versions", async () => {
    const { db, items, reviewVersions } = itemSetup();
    renderItem(db, items.review.id, `?tab=script&compare=${reviewVersions.v4.id}`);
    const diff = await screen.findByTestId("script-diff");
    const removed = Array.from(diff.querySelectorAll("del")).map((node) =>
      node.textContent?.trim(),
    );
    const added = Array.from(diff.querySelectorAll("ins")).map((node) => node.textContent?.trim());
    expect(removed).toEqual(["refuses"]);
    expect(added).toEqual(["rejects"]);
    expect(screen.getByText("v4 → v5")).toBeInTheDocument();
    expect(screen.getByText("1 added")).toBeInTheDocument();
  });

  it("saves edits as a new version on top of the current one", async () => {
    const { db, items } = itemSetup();
    const requests = recordRequests();
    const baseId = items.script.currentVersionId;
    const { user } = renderItem(db, items.script.id, "?tab=script");
    await user.click(await screen.findByRole("button", { name: "Edit script" }));
    const first = await screen.findByRole("textbox", { name: "Segment 1 text" });
    await user.clear(first);
    await user.type(first, "A new opening line.");
    // ⌥↓ moves the segment, and focus follows it.
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(screen.getByRole("textbox", { name: "Segment 2 text" })).toHaveValue(
      "A new opening line.",
    );
    expect(screen.getByRole("textbox", { name: "Segment 2 text" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Save as new version" }));
    await waitFor(() => expect(bodiesOf(requests, "POST", "/versions")).toHaveLength(1));
    const body = bodiesOf(requests, "POST", "/versions")[0] as {
      baseVersionId: string;
      script: { segments: { text: string }[] };
    };
    expect(body.baseVersionId).toBe(baseId);
    expect(body.script.segments[1]?.text).toBe("A new opening line.");
    expect(await screen.findByRole("button", { name: "Edit script" })).toBeInTheDocument();
    expect(db.contentItems.find((item) => item.id === items.script.id)?.versionNo).toBe(3);
  });

  it("shows a conflict when another version was saved first, and saves on top", async () => {
    const { db, items } = itemSetup();
    const requests = recordRequests();
    const baseId = items.script.currentVersionId;
    const { user } = renderItem(db, items.script.id, "?tab=script");
    await user.click(await screen.findByRole("button", { name: "Edit script" }));
    const field = await screen.findByRole("textbox", { name: "Segment 1 text" });
    await user.type(field, " Edited.");

    // Another writer adds a version the page has not heard about.
    const stored = db.contentItems.find((item) => item.id === items.script.id);
    if (!stored) throw new Error("missing item");
    const newer = mockVersion({ itemId: stored.id, versionNo: 3, stage: "script" });
    db.contentVersions.push(newer);
    stored.currentVersionId = newer.id;
    stored.versionNo = 3;

    await user.click(screen.getByRole("button", { name: "Save as new version" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/newer version of this video was saved/);
    expect((field as HTMLTextAreaElement).value).toContain("Edited.");

    await user.click(within(alert).getByRole("button", { name: "Save on top" }));
    await waitFor(() => expect(bodiesOf(requests, "POST", "/versions")).toHaveLength(2));
    const bases = bodiesOf(requests, "POST", "/versions").map(
      (body) => (body as { baseVersionId: string }).baseVersionId,
    );
    expect(bases).toEqual([baseId, newer.id]);
    await waitFor(() => expect(stored.versionNo).toBe(4));
  });
});

describe("storyboard", () => {
  it("lists frames with card, tier, purpose and timing, and edits slots into a new version", async () => {
    const { db, items } = itemSetup();
    const requests = recordRequests();
    const { user } = renderItem(db, items.review.id, "?tab=storyboard");
    const frames = await screen.findByRole("list", { name: "Frames" });
    const first = within(frames).getAllByRole("listitem")[0] as HTMLElement;
    expect(within(first).getByText("vox-explainer.t1.section.circle")).toBeInTheDocument();
    expect(within(first).getByText("Tier 1")).toBeInTheDocument();
    expect(within(first).getByText("section")).toBeInTheDocument();
    expect(within(first).getByRole("img", { name: /^Plays from \[00:00\.0/ })).toBeInTheDocument();

    await user.click(within(first).getByRole("button", { name: "Edit the slots of frame 1" }));
    const headline = within(first).getByRole("textbox", { name: "headline" });
    await user.clear(headline);
    await user.type(headline, "One owner");
    await user.click(within(first).getByRole("button", { name: "Save as new version" }));
    await waitFor(() => expect(bodiesOf(requests, "POST", "/versions")).toHaveLength(1));
    const body = bodiesOf(requests, "POST", "/versions")[0] as {
      storyboard: { frames: { slots: Record<string, string> }[] };
    };
    expect(body.storyboard.frames[0]?.slots.headline).toBe("One owner");
  });
});

describe("voice takes", () => {
  it("marks the take in use and switches to another with versions.edit", async () => {
    const { db, items, reviewVersions } = itemSetup();
    const requests = recordRequests();
    const baseId = items.review.currentVersionId;
    const { user } = renderItem(db, items.review.id, "?tab=voice");
    const list = await screen.findByRole("list", { name: "Voice takes" });
    const current = within(list).getByRole("listitem", { name: "voice-v5.mp3" });
    const earlier = within(list).getByRole("listitem", { name: "voice-v4.mp3" });
    expect(within(current).getByText("In use")).toBeInTheDocument();
    expect(within(current).queryByRole("button", { name: "Use this take" })).toBeNull();

    await user.click(within(earlier).getByRole("button", { name: "Use this take" }));
    await waitFor(() =>
      expect(bodiesOf(requests, "POST", "/versions")).toEqual([
        {
          baseVersionId: baseId,
          voiceAssetId: reviewVersions.v4.voiceAssetId,
        },
      ]),
    );
    // A new take drops the render, so the item leaves review for the voice stage.
    await headerPill("Voice");
    await waitFor(() =>
      expect(
        within(screen.getByRole("listitem", { name: "voice-v4.mp3" })).getByText("In use"),
      ).toBeInTheDocument(),
    );
  });

  it("plays takes from presigned URLs that are refreshed before they expire", async () => {
    const { db, items } = itemSetup();
    let issued = 0;
    const urls = [
      http.get(`*${routes["assets.url"].path}`, ({ params }) => {
        issued += 1;
        // Expires in just over a minute, so the refresh is due straight away.
        return HttpResponse.json({
          url: `https://media.example.test/${String(params.id)}?n=${issued}`,
          expiresAt: new Date(Date.now() + 61_000).toISOString(),
        });
      }),
    ];
    // The script item has no voice yet: give it one take.
    db.assets.push(
      mockAsset({
        kind: "voice",
        workspaceId: items.script.workspaceId,
        itemId: items.script.id,
        filename: "take.mp3",
      }),
    );
    const { user } = renderItem(db, items.script.id, "", urls);
    await heading(items.script.title);
    await user.click(screen.getByRole("tab", { name: "Voice" }));
    const player = await screen.findByLabelText("Play take.mp3");
    expect(player).not.toHaveAttribute("autoplay");
    expect(player).toHaveAttribute("preload", "none");
    await waitFor(() => expect(player.getAttribute("src")).toMatch(/\?n=1$/));
    await waitFor(() => expect(player.getAttribute("src")).toMatch(/\?n=[2-9]$/), {
      timeout: 4_000,
    });
  });
});

/** Makes the page's body this wide; jsdom has no layout, so the page reads the window. */
function withColumnWidth(width: number) {
  const previous = window.innerWidth;
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  });
  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: previous });
  });
}

describe("video stage", () => {
  it("plays the render beside the tabs in a player that never autoplays", async () => {
    const { db, items } = itemSetup();
    renderItem(db, items.review.id);
    const stage = await screen.findByRole("region", { name: "Video" });
    const video = within(stage).getByLabelText(items.review.title) as HTMLVideoElement;
    expect(video.tagName).toBe("VIDEO");
    expect(video).not.toHaveAttribute("autoplay");
    expect(video).not.toHaveAttribute("controls");
    await waitFor(() => expect(video.getAttribute("src")).toContain("/mock-media/"));
    await waitFor(() => expect(video.getAttribute("poster")).toContain("/mock-media/"));
    expect(within(stage).getByRole("slider", { name: "Seek" })).toBeInTheDocument();
    expect(within(stage).getByRole("combobox", { name: "Platform preview" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Video" })).not.toBeInTheDocument();
  });

  it("opens Details from an old video-tab link, with the file and a download", async () => {
    const { db, items } = itemSetup();
    renderItem(db, items.review.id, "?tab=video");
    expect(await screen.findByRole("tab", { name: "Details" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByText("1080 × 1920")).toBeInTheDocument();
    expect(screen.getByText("30 fps")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download" })).toBeEnabled();
    expect(actions()).not.toContain("Produce");
  });

  it("has no player and no file for an item without a render", async () => {
    const { db, items } = itemSetup();
    const { user } = renderItem(db, items.script.id);
    await heading(items.script.title);
    expect(screen.queryByRole("region", { name: "Video" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Details" }));
    expect(await screen.findByText("No file yet.")).toBeInTheDocument();
  });

  it("opens on the storyboard, else the voice, else the script", async () => {
    const { db, items } = itemSetup();
    renderItem(db, items.review.id);
    await heading(items.review.title);
    const selected = screen.getAllByRole("tab").find((tab) => tab.ariaSelected === "true");
    const current = db.contentVersions.find((v) => v.id === items.review.currentVersionId);
    expect(selected).toHaveTextContent(
      current?.hasStoryboard ? "Storyboard" : current?.voiceAssetId ? "Voice" : "Script",
    );
  });
});

describe("versions", () => {
  it("lists versions in a picker on the tab bar and shows an earlier one", async () => {
    const { db, items, reviewVersions } = itemSetup();
    const { user, router } = renderItem(db, items.review.id, "?tab=script");
    const picker = await screen.findByRole("button", {
      name: "Versions, showing version 5 of 5",
    });
    expect(picker).toHaveTextContent("v5· Current");
    await user.click(picker);
    const timeline = await screen.findByRole("region", { name: "Versions" });
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(5);
    await user.click(within(timeline).getByRole("button", { name: "Show version 4" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Versions" })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText("Showing v4, an earlier version.")).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({ version: reviewVersions.v4.id });
    expect(
      screen.getByRole("button", { name: "Versions, showing version 4 of 5" }),
    ).toHaveTextContent("Earlier");
  });
});

describe("producer chat", () => {
  describe("on a narrow page", () => {
    withColumnWidth(1024);

    it("is a tab beside the parts of the video", async () => {
      const { db, items } = itemSetup();
      const { user } = renderItem(db, items.review.id, "?tab=script");
      await heading(items.review.title);
      expect(screen.queryByRole("region", { name: "Producer chat" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("tab", { name: "Chat" }));
      const chat = await screen.findByRole("region", { name: "Producer chat" });
      expect(await within(chat).findByText("No messages yet")).toBeInTheDocument();
      await waitFor(() =>
        expect(db.conversations.find((c) => c.contentItemId === items.review.id)).toBeDefined(),
      );
    });
  });

  describe("on a wide page", () => {
    withColumnWidth(1440);

    it("is a column beside the tabs, and has no tab", async () => {
      const { db, items } = itemSetup();
      renderItem(db, items.review.id, "?tab=script");
      const chat = await screen.findByRole("region", { name: "Producer chat" });
      expect(await within(chat).findByText("No messages yet")).toBeInTheDocument();
      expect(screen.queryByRole("tab", { name: "Chat" })).not.toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Video" })).toBeInTheDocument();
    });

    it("is a column from 1000px when there is no stage", async () => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1100 });
      const { db, items } = itemSetup();
      renderItem(db, items.script.id);
      expect(await screen.findByRole("region", { name: "Producer chat" })).toBeInTheDocument();
      expect(screen.queryByRole("tab", { name: "Chat" })).not.toBeInTheDocument();
    });
  });
});
