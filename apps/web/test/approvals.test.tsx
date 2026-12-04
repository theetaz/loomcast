import type { ApprovalItem, ContentItem } from "@loomcast/contracts";
import { routes } from "@loomcast/contracts";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { delay, getResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatSpan, slotCountdown } from "@/features/approvals/countdown";
import { compareApprovals, compareMissed } from "@/features/approvals/queries";
import { suggestedTime } from "@/features/approvals/RescheduleDialog";
import { mockPost } from "@/mocks/calendar";
import { mockContentItem, updateContentItem } from "@/mocks/content";
import { MOCK_USER } from "@/mocks/db";
import { createHandlers } from "@/mocks/handlers";
import { CALENDAR_NOW, calendarSetup } from "./support/calendar";
import { recordRequests } from "./support/kb";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";

const HOUR = 60 * 60_000;
const NOW = Date.parse(CALENDAR_NOW);
const inHours = (hours: number) => new Date(NOW + hours * HOUR).toISOString();

beforeEach(() => {
  // Only the clock is fixed; timers stay real for the router, MSW and user-event.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(CALENDAR_NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * The calendar setup plus four videos in review and one missed post:
 * - `soon`: a planned Threads post in 1 h 30 m (red);
 * - `tomorrow`: a queued Instagram post in 22 h (amber);
 * - `later`: Instagram and Threads posts, the first in 57 h (blue);
 * - `undated`: no post yet, waiting longest of all (last anyway);
 * - `missed`: the approved `result` item's Threads post, due 15 hours ago.
 */
function approvalsSetup() {
  const setup = calendarSetup();
  const { db, workspace, series, channels } = setup;
  const add = (title: string, updatedAt: string): ContentItem => {
    const { item, versions } = mockContentItem({
      workspaceId: workspace.id,
      seriesId: series.ownership.id,
      title,
      state: "review",
      versionNo: 4,
      createdBy: MOCK_USER.id,
      createdAt: "2026-10-01T08:00:00.000Z",
      updatedAt,
    });
    db.contentItems.push(item);
    db.contentVersions.push(...versions);
    return item;
  };
  const undated = add("Lifetimes without tears", "2026-10-02T08:00:00.000Z");
  const later = add("Borrowing in one picture", "2026-10-05T08:00:00.000Z");
  const tomorrow = add("Clone is not free", "2026-10-06T08:00:00.000Z");
  const soon = add("Slices point at memory", "2026-10-07T08:00:00.000Z");
  db.posts.push(
    mockPost({
      item: soon,
      channel: channels.threads,
      scheduledAt: inHours(1.5),
      status: "planned",
    }),
    mockPost({ item: tomorrow, channel: channels.instagram, scheduledAt: inHours(22) }),
    mockPost({ item: later, channel: channels.threads, scheduledAt: inHours(60) }),
    mockPost({ item: later, channel: channels.instagram, scheduledAt: inHours(57) }),
  );
  const missed = mockPost({
    item: setup.items.result,
    channel: channels.threads,
    scheduledAt: inHours(-15),
    status: "missed",
    createdAt: "2026-10-01T08:00:00.000Z",
  });
  db.posts.push(missed);
  return { ...setup, review: { soon, tomorrow, later, undated }, missed };
}

const REVIEW = "/w/rust-in-60-seconds/review";

/**
 * The setup plus `count` more videos in review without a slot, "Video 01" waiting longest. They
 * wait longer than the setup's undated video, so they come before it: the three with a slot, the
 * new videos, then the undated one.
 */
function manyWaiting(count: number) {
  const setup = approvalsSetup();
  for (let index = 1; index <= count; index += 1) {
    const { item, versions } = mockContentItem({
      workspaceId: setup.workspace.id,
      title: `Video ${String(index).padStart(2, "0")}`,
      state: "review",
      createdAt: "2026-09-01T08:00:00.000Z",
      updatedAt: new Date(Date.parse("2026-09-01T08:00:00.000Z") + index * HOUR).toISOString(),
    });
    setup.db.contentItems.push(item);
    setup.db.contentVersions.push(...versions);
  }
  return setup;
}

function findQueue() {
  return screen.findByRole("table", { name: "Videos waiting for approval" }, { timeout: 5000 });
}

/** The table's body rows: one per video, named by its title. Read under an open dialog too. */
function waitingRows() {
  const table = screen.getByRole("table", { name: "Videos waiting for approval", hidden: true });
  return within(table)
    .getAllByRole("row", { hidden: true })
    .filter((row) => row.hasAttribute("data-item-id"));
}

function waitingTitles() {
  return waitingRows().map((row) => row.getAttribute("aria-label"));
}

function waitingRow(title: string) {
  const row = waitingRows().find((entry) => entry.getAttribute("aria-label") === title);
  if (!row) throw new Error(`expected a row for ${title}`);
  return row;
}

/** The toast with this title about this video; toasts of earlier tests may still be showing. */
function findToast(title: string, description: string) {
  return waitFor(() => {
    const toast = [...document.querySelectorAll<HTMLElement>("[data-sonner-toast]")].find(
      (node) =>
        within(node).queryByText(title) !== null && within(node).queryByText(description) !== null,
    );
    if (!toast) throw new Error(`expected a "${title}" toast for ${description}`);
    return toast;
  });
}

function countdownOf(row: HTMLElement) {
  const pill = row.querySelector<HTMLElement>("[data-countdown]");
  if (!pill) throw new Error("expected a countdown");
  return { tone: pill.dataset.tone, text: pill.textContent };
}

describe("review page", () => {
  it("lists videos nearest slot first, each with a countdown, and videos without a slot last", async () => {
    const { db, review } = approvalsSetup();
    renderApp("/review", db);
    const queue = await screen.findByRole("region", { name: "Review queue" }, { timeout: 5000 });
    await within(queue).findByRole("table", { name: "Videos waiting for approval" });

    expect(waitingTitles()).toEqual([
      review.soon.title,
      review.tomorrow.title,
      review.later.title,
      review.undated.title,
    ]);
    expect(countdownOf(waitingRow(review.soon.title))).toEqual({
      tone: "red",
      text: "1h 30m1h 30m until its slot",
    });
    expect(countdownOf(waitingRow(review.tomorrow.title)).tone).toBe("amber");
    expect(countdownOf(waitingRow(review.later.title))).toMatchObject({ tone: "blue" });
    expect(countdownOf(waitingRow(review.later.title)).text).toMatch(/^2d 9h/);
    // Neither a slot nor a target date.
    expect(countdownOf(waitingRow(review.undated.title)).text).toMatch(/^No slot/);
    // Narrow tables fold the channels and details into the title's sub-line; jsdom shows both.
    expect(
      within(waitingRow(review.later.title)).getAllByText(
        "Posts on @rustin60 (Instagram), Rust threads (Threads)",
      )[0],
    ).toBeInTheDocument();
    // The length of a rendered video follows its version.
    expect(within(waitingRow(review.soon.title)).getAllByText("0:42")[0]).toBeInTheDocument();
    expect(screen.getByText(/4 videos waiting/)).toHaveTextContent(
      "4 videos waiting · 2 due within a day",
    );
    // Everything fits on one page.
    expect(screen.queryByRole("navigation", { name: "Pagination, videos" })).toBeNull();
  });

  it("counts both lists on their tabs", async () => {
    const { db } = approvalsSetup();
    renderApp("/review", db);
    await findQueue();
    const tabs = screen.getByRole("tablist", { name: "Review sections" });
    const waiting = within(tabs).getByRole("tab", { name: "To review, 4" });
    expect(waiting).toHaveAttribute("aria-selected", "true");
    const missed = within(tabs).getByRole("tab", { name: "Missed posts, 1" });
    expect(missed.querySelector("[data-count]")).toHaveClass("text-destructive");
  });

  it("shows the target date of a video without a slot", async () => {
    const { db, review } = approvalsSetup();
    const undated = db.contentItems.find((item) => item.id === review.undated.id);
    if (undated) undated.targetAt = inHours(5);
    renderApp("/review", db);
    await findQueue();
    const countdown = countdownOf(waitingRow(review.undated.title));
    expect(countdown).toEqual({ tone: "amber", text: "Due in 5hPublishes in 5h" });
  });

  it("switches tabs through the address, and Back returns", async () => {
    const { db, items } = approvalsSetup();
    const { user, router, history } = renderApp(REVIEW, db);
    await findQueue();

    await user.click(screen.getByRole("tab", { name: "Missed posts, 1" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: "missed" }));
    const list = await screen.findByRole("list", { name: "Missed posts" });
    expect(within(list).getByRole("listitem", { name: /^Result/ })).toBeInTheDocument();
    expect(items.result.title).toMatch(/^Result/);
    expect(screen.queryByRole("region", { name: "Review queue" })).toBeNull();

    act(() => history.back());
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(await findQueue()).toBeInTheDocument();
  });

  it("reads numbered pages from the address and starts a new tab on its first page", async () => {
    // 20 more videos without a slot after the setup's four.
    const { db } = manyWaiting(20);
    const requests = recordRequests();
    const { user, router, history } = renderApp(REVIEW, db);
    await findQueue();
    // 15 a page by default.
    expect(waitingTitles()).toHaveLength(15);
    const nav = screen.getByRole("navigation", { name: "Pagination, videos" });
    expect(nav).toHaveTextContent("1–15 of 24 videos");
    expect(screen.getByRole("tab", { name: "To review, 24" })).toBeInTheDocument();

    await user.click(within(nav).getByRole("link", { name: "Next page" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 2 }));
    await waitFor(() => expect(waitingTitles()[0]).toBe("Video 13"));
    expect(waitingTitles()).toHaveLength(9);
    expect(
      requests
        .filter((request) => request.path === "/api/approvals/pages")
        .map((request) => request.query.get("page")),
    ).toContain("2");

    act(() => history.back());
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await waitFor(() => expect(waitingTitles()).toHaveLength(15));

    // A new tab starts on page 1 and keeps the page size.
    act(() => {
      void router.navigate({ href: `${REVIEW}?page=2&size=10` });
    });
    await waitFor(() => expect(waitingTitles()[0]).toBe("Video 08"));
    await user.click(screen.getByRole("tab", { name: "Missed posts, 1" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: "missed", size: 10 }));
  });

  it("holds a page's place while it loads: the header and a row for each video of the page", async () => {
    const { db } = manyWaiting(20);
    renderApp(`${REVIEW}?size=10`, db, [
      http.get(`*${routes["approvals.inboxPage"].path}`, async () => {
        await delay("infinite");
      }),
    ]);
    const queue = await screen.findByRole("region", { name: "Review queue" }, { timeout: 5000 });
    const skeleton = queue.querySelector("[data-skeleton]");
    // The header row, then one placeholder per video of the page.
    expect(skeleton?.children).toHaveLength(11);
  });

  it("answers a page past the end with the last page", async () => {
    const { db, review } = manyWaiting(20);
    const { router } = renderApp(`${REVIEW}?page=9&size=10`, db);
    await findQueue();
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 3, size: 10 }));
    await waitFor(() =>
      expect(waitingTitles()).toEqual(["Video 18", "Video 19", "Video 20", review.undated.title]),
    );
  });

  it("takes a decided video off its page, moves the next one up and updates the counts", async () => {
    const { db, review } = manyWaiting(20);
    const { user } = renderApp(`${REVIEW}?size=10`, db);
    await findQueue();
    expect(waitingTitles()).toHaveLength(10);
    expect(waitingTitles()).not.toContain("Video 08");

    await user.click(screen.getByRole("button", { name: `Approve ${review.soon.title}` }));

    await waitFor(() => expect(waitingTitles()).not.toContain(review.soon.title));
    await waitFor(() => expect(waitingTitles()).toContain("Video 08"));
    expect(waitingTitles()).toHaveLength(10);
    expect(screen.getByRole("tab", { name: "To review, 23" })).toBeInTheDocument();
    expect(screen.getByText(/23 videos waiting/)).toHaveTextContent(
      "23 videos waiting · 1 due within a day",
    );
  });

  it("lands on the last page when its only video is decided", async () => {
    // 21 videos: the third page of ten holds one.
    const { db, review } = manyWaiting(17);
    const { user, router } = renderApp(`${REVIEW}?page=3&size=10`, db);
    await findQueue();
    expect(waitingTitles()).toEqual([review.undated.title]);

    await user.click(screen.getByRole("button", { name: `Approve ${review.undated.title}` }));

    await waitFor(() => expect(router.state.location.search).toEqual({ page: 2, size: 10 }));
    await waitFor(() => expect(waitingTitles()[0]).toBe("Video 08"));
    expect(screen.getByRole("tab", { name: "To review, 20" })).toBeInTheDocument();
  });

  it("moves with j and k between titles and opens the focused video with Enter", async () => {
    const { db, review } = approvalsSetup();
    const { user, router } = renderApp(REVIEW, db);
    await findQueue();
    const link = (item: ContentItem) => screen.getByRole("link", { name: item.title });

    await user.keyboard("j");
    expect(link(review.soon)).toHaveFocus();
    await user.keyboard("jj");
    expect(link(review.later)).toHaveFocus();
    await user.keyboard("k");
    expect(link(review.tomorrow)).toHaveFocus();
    await user.keyboard("{End}");
    expect(link(review.undated)).toHaveFocus();
    await user.keyboard("j");
    expect(link(review.undated)).toHaveFocus();
    // Tab still reaches the row's buttons.
    await user.tab();
    expect(screen.getByRole("button", { name: `Approve ${review.undated.title}` })).toHaveFocus();

    // From a button, `k` comes back to the row it left.
    await user.keyboard("k");
    expect(link(review.undated)).toHaveFocus();
    await user.keyboard("{Home}");
    expect(link(review.soon)).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/w/rust-in-60-seconds/content/${review.soon.id}`,
      ),
    );
  });

  it("ignores j and k while typing what should change", async () => {
    const { db, review } = approvalsSetup();
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    await user.click(
      screen.getByRole("button", { name: `Request changes to ${review.tomorrow.title}` }),
    );
    const box = screen.getByLabelText("What should change?");
    expect(box).toHaveFocus();
    await user.keyboard("jk");
    expect(box).toHaveFocus();
    expect(box).toHaveValue("jk");
  });

  it("offers the Library when nothing waits", async () => {
    const { db, workspace } = approvalsSetup();
    db.contentItems = db.contentItems.filter((item) => item.state !== "review");
    renderApp(REVIEW, db);
    expect(await screen.findByText("Nothing to review", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Library" })).toHaveAttribute(
      "href",
      `/w/${workspace.slug}/library`,
    );
    expect(screen.queryByRole("tab", { name: /^To review,/ })).toBeNull();
  });

  it("approves a video from its row on the version it shows", async () => {
    const { db, review } = approvalsSetup();
    const requests = recordRequests();
    const { user } = renderApp("/review", db);
    await findQueue();

    await user.click(screen.getByRole("button", { name: `Approve ${review.tomorrow.title}` }));

    await waitFor(() => expect(waitingTitles()).not.toContain(review.tomorrow.title));
    expect(requests.find((request) => request.method === "POST")).toMatchObject({
      path: `/api/content/${review.tomorrow.id}/reviews`,
      body: { versionId: review.tomorrow.currentVersionId, decision: "approve" },
    });
    expect(db.contentItems.find((item) => item.id === review.tomorrow.id)?.state).toBe("approved");
    expect(await screen.findByText("Approved")).toBeInTheDocument();
  });

  it("confirms each decision even when the live stream removes the row first", async () => {
    // The API publishes the item's new state before it answers, so with the stream open the row
    // leaves the page (and unmounts) before the decision's response arrives.
    const { db, review } = approvalsSetup();
    const stream = fakeStream(db);
    const late = http.post(`*${routes["reviews.create"].path}`, async ({ request, params }) => {
      const response = await getResponse(createHandlers(db), request);
      const title = db.contentItems.find((item) => item.id === params.id)?.title;
      await waitFor(() => expect(waitingTitles()).not.toContain(title));
      return response;
    });
    const { user } = renderApp("/review", db, [late], { createEventSource: stream.factory });
    await findQueue();

    await user.click(screen.getByRole("button", { name: `Approve ${review.later.title}` }));
    expect(await findToast("Approved", review.later.title)).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: `Request changes to ${review.undated.title}` }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Request changes" });
    await user.type(within(dialog).getByLabelText("What should change?"), "The hook runs long.");
    await user.click(within(dialog).getByRole("button", { name: "Request changes" }));
    expect(
      await findToast("Changes requested", `${review.undated.title} is back in Script.`),
    ).toBeInTheDocument();
  });

  it("follows a decision taken elsewhere", async () => {
    const { db, review } = approvalsSetup();
    const stream = fakeStream(db);
    renderApp(REVIEW, db, [], { createEventSource: stream.factory });
    await findQueue();

    act(() => {
      updateContentItem(db, review.later.id, (item) => {
        item.state = "approved";
      });
    });
    await waitFor(() => expect(waitingTitles()).not.toContain(review.later.title));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "To review, 3" })).toBeInTheDocument(),
    );
  });

  it("asks for changes in a dialog, needs a comment first, and takes the row off", async () => {
    const { db, review } = approvalsSetup();
    const requests = recordRequests();
    const { user } = renderApp("/review", db);
    await findQueue();

    const trigger = screen.getByRole("button", { name: `Request changes to ${review.soon.title}` });
    await user.click(trigger);
    // A dialog, not a form inside the row.
    expect(within(waitingRow(review.soon.title)).queryByRole("form")).toBeNull();
    const dialog = await screen.findByRole("dialog", { name: "Request changes" });
    const send = within(dialog).getByRole("button", { name: "Request changes" });
    await user.click(send);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Say what should change.");
    expect(requests.some((request) => request.method === "POST")).toBe(false);

    await user.type(within(dialog).getByLabelText("What should change?"), "The hook runs long.");
    const revise = within(dialog).getByRole("checkbox", {
      name: "Also ask the studio agent to rewrite the script now",
    });
    await waitFor(() => expect(revise).toBeEnabled());
    await user.click(revise);
    await user.click(send);

    await waitFor(() => expect(waitingTitles()).not.toContain(review.soon.title));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(requests.find((request) => request.method === "POST")?.body).toEqual({
      versionId: review.soon.currentVersionId,
      decision: "request_changes",
      comment: "The hook runs long.",
      enqueueRevision: false,
    });
    expect(db.contentItems.find((item) => item.id === review.soon.id)?.state).not.toBe("review");
    // The row at that index now has focus.
    await waitFor(() =>
      expect(screen.getByRole("link", { name: review.tomorrow.title })).toHaveFocus(),
    );
  });

  it("returns focus to the button that opened the dialog when it is cancelled", async () => {
    const { db, review } = approvalsSetup();
    const { user } = renderApp("/review", db);
    await findQueue();
    const trigger = screen.getByRole("button", {
      name: `Request changes to ${review.later.title}`,
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Request changes" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).toHaveFocus();
    expect(waitingTitles()).toContain(review.later.title);
  });

  it("says why a decision failed and reloads the page", async () => {
    const { db, review } = approvalsSetup();
    const { user } = renderApp("/review", db);
    await findQueue();
    // A newer version arrived since the page loaded.
    const item = db.contentItems.find((entry) => entry.id === review.later.id);
    if (item) item.currentVersionId = "00000000-0000-4000-8000-00000000beef";

    await user.click(screen.getByRole("button", { name: `Approve ${review.later.title}` }));
    expect(await screen.findByText("Couldn't approve")).toBeInTheDocument();
    expect(
      screen.getByText("The video changed since the list loaded. It now shows the latest version."),
    ).toBeInTheDocument();
    expect(waitingTitles()).toContain(review.later.title);
  });

  it("lists the videos in a table whose titles open the video from Review", async () => {
    const { db, review } = approvalsSetup();
    renderApp(REVIEW, db);
    const table = await findQueue();
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((head) => head.textContent),
    ).toEqual(["Video", "Details", "Channels", "Slot", "Actions"]);
    const row = waitingRow(review.soon.title);
    expect(row).toHaveAttribute("data-item-id", review.soon.id);
    expect(within(row).getByRole("link", { name: review.soon.title })).toHaveAttribute(
      "href",
      `/w/rust-in-60-seconds/content/${review.soon.id}?from=review`,
    );
  });

  it("puts focus on the row now at that place after approving from a row", async () => {
    const { db, review } = approvalsSetup();
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    await user.click(screen.getByRole("button", { name: `Approve ${review.tomorrow.title}` }));
    await waitFor(() => expect(waitingTitles()).not.toContain(review.tomorrow.title));
    await waitFor(() =>
      expect(screen.getByRole("link", { name: review.later.title })).toHaveFocus(),
    );
  });

  it("offers every action in one menu, from the button and on right-click", async () => {
    const { db, review } = approvalsSetup();
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    const expected = [
      "WatchSpace",
      "OpenEnter",
      "Open in new tab",
      "Approve",
      "Request changes…",
      "Copy link",
      "Download video",
      "Reject…",
      "Archive…",
    ];

    await user.click(screen.getByRole("button", { name: `Actions for ${review.later.title}` }));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(expected);
    expect(within(menu).getByRole("menuitem", { name: "Reject…" })).toHaveAttribute(
      "data-variant",
      "destructive",
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.contextMenu(waitingRow(review.later.title));
    const context = await screen.findByRole("menu", { name: `Actions for ${review.later.title}` });
    expect(
      within(context)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(expected);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // Shift+F10 and the Menu key fire `contextmenu` on the focused title link.
    const link = screen.getByRole("link", { name: review.soon.title });
    link.focus();
    fireEvent.contextMenu(link);
    expect(
      await screen.findByRole("menu", { name: `Actions for ${review.soon.title}` }),
    ).toBeInTheDocument();
  });

  it("rejects from the menu only after asking", async () => {
    const { db, review } = approvalsSetup();
    const requests = recordRequests();
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    await user.click(screen.getByRole("button", { name: `Actions for ${review.later.title}` }));
    await user.click(await screen.findByRole("menuitem", { name: "Reject…" }));

    const confirm = await screen.findByRole("alertdialog", {
      name: `Reject ${review.later.title}?`,
    });
    expect(requests.some((request) => request.method === "POST")).toBe(false);
    await user.click(within(confirm).getByRole("button", { name: "Reject" }));

    await waitFor(() => expect(waitingTitles()).not.toContain(review.later.title));
    expect(requests.find((request) => request.method === "POST")).toMatchObject({
      path: `/api/content/${review.later.id}/reviews`,
      body: { versionId: review.later.currentVersionId, decision: "reject" },
    });
    expect(await findToast("Rejected", review.later.title)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("archives from the menu only after asking", async () => {
    const { db, review } = approvalsSetup();
    const requests = recordRequests();
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    fireEvent.contextMenu(waitingRow(review.soon.title));
    await user.click(await screen.findByRole("menuitem", { name: "Archive…" }));

    const confirm = await screen.findByRole("alertdialog", {
      name: `Archive ${review.soon.title}?`,
    });
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(requests.some((request) => request.method === "POST")).toBe(false);

    fireEvent.contextMenu(waitingRow(review.soon.title));
    await user.click(await screen.findByRole("menuitem", { name: "Archive…" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Archive" }),
    );
    await waitFor(() => expect(waitingTitles()).not.toContain(review.soon.title));
    expect(requests.find((request) => request.method === "POST")?.path).toBe(
      `/api/content/${review.soon.id}/archive`,
    );
    expect(db.contentItems.find((item) => item.id === review.soon.id)?.state).toBe("archived");
  });

  it("copies the video's link from the menu", async () => {
    const { db, review } = approvalsSetup();
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    await user.click(screen.getByRole("button", { name: `Actions for ${review.soon.title}` }));
    await user.click(await screen.findByRole("menuitem", { name: "Copy link" }));
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe(
        `${window.location.origin}/w/rust-in-60-seconds/content/${review.soon.id}?from=review`,
      ),
    );
  });

  it("offers the download only for a rendered video", async () => {
    const { db, review } = approvalsSetup();
    const version = db.contentVersions.find(
      (entry) => entry.id === review.undated.currentVersionId,
    );
    if (version) version.renderAssetId = null;
    const { user, queryClient } = renderApp(REVIEW, db);
    await findQueue();

    await user.click(screen.getByRole("button", { name: `Actions for ${review.soon.title}` }));
    await waitFor(() =>
      expect(screen.getByRole("menuitem", { name: "Download video" })).not.toHaveAttribute(
        "data-disabled",
      ),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await user.click(screen.getByRole("button", { name: `Actions for ${review.undated.title}` }));
    const download = await screen.findByRole("menuitem", { name: "Download video" });
    // Once the video's detail has loaded, it still has no render.
    await waitFor(() =>
      expect(queryClient.getQueryData(["content", "detail", review.undated.id])).toBeDefined(),
    );
    expect(download).toHaveAttribute("data-disabled");
  });

  it("approves nothing from a key alone", async () => {
    const { db, review } = approvalsSetup();
    const requests = recordRequests();
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    screen.getByRole("link", { name: review.soon.title }).focus();
    await user.keyboard("a");
    await user.keyboard("y");
    await user.keyboard("r");
    await user.keyboard("x");
    expect(requests.some((request) => request.method === "POST")).toBe(false);
    expect(waitingTitles()).toContain(review.soon.title);
  });

  it("opens a video from its thumbnail to watch, and closes back to the thumbnail", async () => {
    const { db, review } = approvalsSetup();
    const { user, router } = renderApp(REVIEW, db);
    await findQueue();
    const thumbnail = screen.getByRole("button", { name: `Watch ${review.tomorrow.title}` });

    await user.click(thumbnail);
    const dialog = await screen.findByRole("dialog", { name: review.tomorrow.title });
    expect(router.state.location.search).toEqual({ watch: review.tomorrow.id });
    expect(within(dialog).getByText("2 of 4")).toBeInTheDocument();
    expect(await within(dialog).findByLabelText(review.tomorrow.title)).toBeInstanceOf(
      HTMLVideoElement,
    );
    expect(within(dialog).getByRole("link", { name: "Open full page" })).toHaveAttribute(
      "href",
      `/w/rust-in-60-seconds/content/${review.tomorrow.id}?from=review`,
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(router.state.location.search).toEqual({});
    expect(thumbnail).toHaveFocus();
  });

  it("opens the player from a link with watch, and drops a watch not on the page", async () => {
    const { db, review } = approvalsSetup();
    const { router } = renderApp(`${REVIEW}?watch=${review.later.id}`, db);
    expect(
      await screen.findByRole("dialog", { name: review.later.title }, { timeout: 5000 }),
    ).toBeInTheDocument();

    act(() => {
      void router.navigate({
        href: `${REVIEW}?watch=00000000-0000-4000-8000-00000000beef`,
      });
    });
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the player with Space on a title link", async () => {
    const { db, review } = approvalsSetup();
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    await user.keyboard("jj");
    expect(screen.getByRole("link", { name: review.tomorrow.title })).toHaveFocus();
    await user.keyboard(" ");
    expect(await screen.findByRole("dialog", { name: review.tomorrow.title })).toBeInTheDocument();
  });

  it("steps through the page in the player, replacing the address", async () => {
    const { db, review } = approvalsSetup();
    const { user, router, history } = renderApp(REVIEW, db);
    await findQueue();
    await user.click(screen.getByRole("button", { name: `Watch ${review.soon.title}` }));
    const dialog = await screen.findByRole("dialog", { name: review.soon.title });
    expect(within(dialog).getByRole("button", { name: "Previous video" })).toBeDisabled();
    const length = history.length;

    const next = within(dialog).getByRole("button", { name: "Next video" });
    await user.click(next);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ watch: review.tomorrow.id }),
    );
    expect(screen.getByRole("dialog", { name: review.tomorrow.title })).toBeInTheDocument();
    // → and ← step too, outside the player and fields.
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(router.state.location.search).toEqual({ watch: review.later.id }));
    await user.keyboard("{ArrowLeft}");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ watch: review.tomorrow.id }),
    );
    expect(history.length).toBe(length);
  });

  it("approves in the player and moves to the next video, or the one before after the last", async () => {
    const { db, review } = approvalsSetup();
    const { user, router } = renderApp(REVIEW, db);
    await findQueue();
    await user.click(screen.getByRole("button", { name: `Watch ${review.later.title}` }));
    let dialog = await screen.findByRole("dialog", { name: review.later.title });

    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    dialog = await screen.findByRole("dialog", { name: review.undated.title });
    expect(router.state.location.search).toEqual({ watch: review.undated.id });
    expect(within(dialog).getByText("3 of 3")).toBeInTheDocument();
    expect(await findToast("Approved", review.later.title)).toBeInTheDocument();

    // The last on the page: the one before moves into view.
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    dialog = await screen.findByRole("dialog", { name: review.tomorrow.title });
    expect(db.contentItems.find((item) => item.id === review.undated.id)?.state).toBe("approved");
  });

  it("closes the player when the page has nothing left", async () => {
    const { db, review } = approvalsSetup();
    db.contentItems = db.contentItems.filter(
      (item) => item.state !== "review" || item.id === review.soon.id,
    );
    const { user, router } = renderApp(REVIEW, db);
    await findQueue();
    await user.click(screen.getByRole("button", { name: `Watch ${review.soon.title}` }));
    const dialog = await screen.findByRole("dialog", { name: review.soon.title });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(router.state.location.search).toEqual({});
    expect(await screen.findByText("Nothing to review")).toBeInTheDocument();
  });

  it("asks for changes in place in the player, and Cancel goes back", async () => {
    const { db, review } = approvalsSetup();
    const requests = recordRequests();
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    await user.click(screen.getByRole("button", { name: `Watch ${review.soon.title}` }));
    const dialog = await screen.findByRole("dialog", { name: review.soon.title });

    await user.click(within(dialog).getByRole("button", { name: "Request changes" }));
    const form = within(dialog).getByRole("form", {
      name: `Request changes to ${review.soon.title}`,
    });
    // No second dialog; the player's time is offered.
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(within(form).getByRole("button", { name: "Add 0:00" })).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(within(dialog).queryByRole("form")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Approve" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Request changes" }));
    await user.type(within(dialog).getByLabelText("What should change?"), "Shorter hook.");
    await user.click(within(dialog).getByRole("button", { name: "Request changes" }));
    expect(await screen.findByRole("dialog", { name: review.tomorrow.title })).toBeInTheDocument();
    expect(requests.find((request) => request.method === "POST")?.body).toMatchObject({
      decision: "request_changes",
      comment: "Shorter hook.",
    });
  });

  it("does not offer Approve in the player for a video that is not rendered", async () => {
    const { db, review } = approvalsSetup();
    const version = db.contentVersions.find((entry) => entry.id === review.soon.currentVersionId);
    if (version) version.renderAssetId = null;
    const { user } = renderApp(REVIEW, db);
    await findQueue();
    await user.click(screen.getByRole("button", { name: `Watch ${review.soon.title}` }));
    const dialog = await screen.findByRole("dialog", { name: review.soon.title });
    expect(await within(dialog).findByText("Not rendered yet")).toBeInTheDocument();
    const approve = within(dialog).getByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription("Approving needs a rendered video.");
    expect(within(dialog).queryByRole("button", { name: /^Play/ })).toBeNull();
  });

  it("switches between the table and the grid, keeping the page, and remembers it", async () => {
    const { db } = manyWaiting(20);
    const { user, router } = renderApp(`${REVIEW}?page=2&size=10`, db);
    await findQueue();
    const view = screen.getByRole("radiogroup", { name: "View" });
    expect(within(view).getByRole("radio", { name: "Table" })).toBeChecked();

    await user.click(within(view).getByRole("radio", { name: "Grid" }));
    const grid = await screen.findByRole("list", { name: "Videos waiting for approval" });
    expect(screen.queryByRole("table")).toBeNull();
    expect(router.state.location.search).toEqual({ page: 2, size: 10 });
    const cards = within(grid).getAllByRole("listitem");
    expect(cards).toHaveLength(10);
    expect(cards[0]).toHaveAttribute("aria-label", "Video 08");
    expect(window.localStorage.getItem("loomcast.review.view")).toBe("grid");

    await user.click(within(view).getByRole("radio", { name: "Table" }));
    await findQueue();
    expect(waitingTitles()[0]).toBe("Video 08");
    expect(window.localStorage.getItem("loomcast.review.view")).toBe("table");
  });

  it("opens in the remembered grid, where j and k and Space work too", async () => {
    window.localStorage.setItem("loomcast.review.view", "grid");
    const { db, review } = approvalsSetup();
    const { user } = renderApp(REVIEW, db);
    const grid = await screen.findByRole(
      "list",
      { name: "Videos waiting for approval" },
      { timeout: 5000 },
    );
    expect(
      within(grid)
        .getAllByRole("listitem")
        .map((card) => card.getAttribute("aria-label")),
    ).toEqual([review.soon.title, review.tomorrow.title, review.later.title, review.undated.title]);
    await user.keyboard("jj");
    expect(screen.getByRole("link", { name: review.tomorrow.title })).toHaveFocus();
    await user.keyboard(" ");
    expect(await screen.findByRole("dialog", { name: review.tomorrow.title })).toBeInTheDocument();
  });

  it("plays a card in place, one at a time, and expands it into quick look", async () => {
    window.localStorage.setItem("loomcast.review.view", "grid");
    const { db, review } = approvalsSetup();
    const { user, router } = renderApp(REVIEW, db);
    await screen.findByRole("list", { name: "Videos waiting for approval" }, { timeout: 5000 });
    const card = (title: string) =>
      within(screen.getByRole("list", { name: "Videos waiting for approval" })).getByRole(
        "listitem",
        { name: title },
      );

    await user.click(screen.getByRole("button", { name: `Play ${review.soon.title}` }));
    const first = await within(card(review.soon.title)).findByLabelText(review.soon.title, {
      selector: "video",
    });
    await waitFor(() => expect((first as HTMLVideoElement).paused).toBe(false));

    await user.click(screen.getByRole("button", { name: `Play ${review.later.title}` }));
    const second = await within(card(review.later.title)).findByLabelText(review.later.title, {
      selector: "video",
    });
    await waitFor(() => expect((second as HTMLVideoElement).paused).toBe(false));
    expect((first as HTMLVideoElement).paused).toBe(true);

    await user.click(screen.getByRole("button", { name: `Expand ${review.later.title}` }));
    expect(await screen.findByRole("dialog", { name: review.later.title })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ watch: review.later.id });
  });

  it("offers no Play on a card whose video is not rendered", async () => {
    window.localStorage.setItem("loomcast.review.view", "grid");
    const { db, review } = approvalsSetup();
    const item = db.contentItems.find((entry) => entry.id === review.undated.id);
    if (item) item.durationMs = null;
    renderApp(REVIEW, db);
    await screen.findByRole("list", { name: "Videos waiting for approval" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: `Play ${review.undated.title}` })).toBeNull();
    expect(screen.getByRole("button", { name: `Play ${review.soon.title}` })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: `Approve ${review.undated.title}` }),
    ).toBeInTheDocument();
  });

  it("reschedules a missed post, which then waits for its new time", async () => {
    const { db, missed, items } = approvalsSetup();
    const loadedAt = missed.updatedAt;
    const requests = recordRequests();
    const { user } = renderApp("/review?tab=missed", db);
    const list = await screen.findByRole("list", { name: "Missed posts" }, { timeout: 5000 });
    const row = within(list).getByRole("listitem", {
      name: `${items.result.title} on Rust threads (Threads)`,
    });
    expect(within(row).getByText("Missed")).toHaveAttribute("data-tone", "red");

    await user.click(
      within(row).getByRole("button", {
        name: `Reschedule ${items.result.title} on Rust threads (Threads)`,
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Reschedule post" });
    await user.click(within(dialog).getByRole("button", { name: "Reschedule" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(requests.find((request) => request.method === "PATCH")).toMatchObject({
      path: `/api/scheduled-posts/${missed.id}`,
      body: {
        scheduledAt: new Date(suggestedTime(NOW)).toISOString(),
        expectedUpdatedAt: loadedAt,
      },
    });
    expect(db.posts.find((post) => post.id === missed.id)?.status).toBe("queued");
    expect(await screen.findByText("No missed posts")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Missed posts" })).toBeInTheDocument(),
    );
  });

  it("opens Review from the old Approvals addresses, narrowed to one workspace", async () => {
    const { db, workspace } = approvalsSetup();
    const requests = recordRequests();
    const { router } = renderApp(`/approvals?workspace=${workspace.id}`, db);
    await findQueue();
    expect(router.state.location.pathname).toBe(`/w/${workspace.slug}/review`);
    const calls = requests.filter((request) => request.path === "/api/approvals/pages");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.query.get("workspaceId") === workspace.id)).toBe(true);

    act(() => {
      void router.navigate({ href: `/w/${workspace.slug}/approvals` });
    });
    await waitFor(() => expect(router.state.location.pathname).toBe(`/w/${workspace.slug}/review`));
  });
});

describe("approval order and countdowns", () => {
  const entry = (id: string, deadlineAt: string | null, updatedAt: string): ApprovalItem => ({
    item: mockContentItem({ id, workspaceId: "p", title: id, state: "review", updatedAt }).item,
    deadlineAt,
    posts: [],
  });

  it("puts the nearest deadline first, then the longest waiting, then by id, undated last", () => {
    const sorted = [
      entry("c", null, "2026-10-01T00:00:00.000Z"),
      entry("b", inHours(5), "2026-10-03T00:00:00.000Z"),
      entry("e", inHours(5), "2026-10-02T00:00:00.000Z"),
      entry("a", inHours(2), "2026-10-09T00:00:00.000Z"),
      entry("d", null, "2026-10-01T00:00:00.000Z"),
    ].sort(compareApprovals);
    expect(sorted.map((item) => item.item.id)).toEqual(["a", "e", "b", "c", "d"]);
  });

  it("lists missed posts most recent first", () => {
    const { items, channels } = calendarSetup();
    const post = (id: string, hours: number) =>
      mockPost({
        id,
        item: items.result,
        channel: channels.threads,
        scheduledAt: inHours(hours),
        status: "missed",
      });
    expect(
      [post("a", -30), post("b", -2), post("c", -12)].sort(compareMissed).map((p) => p.id),
    ).toEqual(["b", "c", "a"]);
  });

  it("colours the time left: red under two hours, amber within a day, blue within three", () => {
    expect(slotCountdown(inHours(1.99), NOW).tone).toBe("red");
    expect(slotCountdown(inHours(2), NOW).tone).toBe("amber");
    expect(slotCountdown(inHours(23.9), NOW).tone).toBe("amber");
    expect(slotCountdown(inHours(24), NOW).tone).toBe("blue");
    expect(slotCountdown(inHours(71), NOW).tone).toBe("blue");
    expect(slotCountdown(inHours(72), NOW).tone).toBe("gray");
    expect(slotCountdown(null, NOW)).toMatchObject({ label: "No slot", tone: "gray" });
    expect(slotCountdown(inHours(-0.5), NOW)).toEqual({
      label: "30m late",
      tone: "red",
      description: "Its slot passed 30m ago",
    });
  });

  it("shows at most two units and never rounds up past the slot", () => {
    expect(formatSpan(10_000)).toBe("1m");
    expect(formatSpan(59.9 * 60_000)).toBe("59m");
    expect(formatSpan(3 * HOUR)).toBe("3h");
    expect(formatSpan(3 * HOUR + 12 * 60_000 + 59_000)).toBe("3h 12m");
    expect(formatSpan(52 * HOUR + 59 * 60_000)).toBe("2d 4h");
    expect(formatSpan(48 * HOUR)).toBe("2d");
  });

  it("suggests the first full hour at least an hour away", () => {
    const suggested = suggestedTime(Date.parse("2026-10-14T08:20:00.000Z"));
    expect(new Date(suggested).getMinutes()).toBe(0);
    expect(suggested - Date.parse("2026-10-14T08:20:00.000Z")).toBeGreaterThanOrEqual(HOUR);
    expect(suggested - Date.parse("2026-10-14T08:20:00.000Z")).toBeLessThanOrEqual(2 * HOUR);
  });
});
