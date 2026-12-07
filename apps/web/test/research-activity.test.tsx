import { type ResearchEvent, STUDIO_ERROR_KINDS, STUDIO_WAIT_REASONS } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayLabel, eventText, groupByDay } from "@/features/research/activity/event-words";
import { taskFailureText, taskWaitView } from "@/features/research/activity/task-words";
import { publish } from "@/mocks/db";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";
import { researchBase, researchSetup } from "./support/research";

const NOW = "2026-12-04T12:00:00.000Z";
const ACTIVITY = `${researchBase}/activity`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

async function tasksTable() {
  return screen.findByRole("table", { name: "Research tasks" });
}

function rowOf(table: HTMLElement, id: string) {
  return within(table)
    .getAllByRole("row")
    .find((row) => row.dataset.taskId === id) as HTMLElement;
}

describe("research activity", () => {
  it("says why each queued task waits, in the run row's words", async () => {
    const { db, seed } = researchSetup();
    renderApp(ACTIVITY, db);
    const table = await tasksTable();
    const context = { agentOnline: true, onlineMacs: 1, platform: "tiktok" };
    for (const reason of STUDIO_WAIT_REASONS) {
      const task = seed.tasks.waiting[reason];
      const row = rowOf(table, task.id);
      expect(row.querySelector("[data-wait]")).toHaveAttribute("data-wait", reason);
      expect(row).toHaveTextContent(taskWaitView(task, context).text);
    }
    expect(rowOf(table, seed.tasks.waiting.no_agent.id)).toHaveTextContent(
      "No studio Mac is online. It starts when one connects.",
    );
    expect(rowOf(table, seed.tasks.waiting.backoff.id)).toHaveTextContent(
      /^.*TikTok asked us to slow down\. Tries again at \d\d:\d\d \(attempt 2 of \d\)\./,
    );
    expect(
      within(rowOf(table, seed.tasks.waiting.backoff.id)).getByRole("button", {
        name: `Try ${seed.tasks.waiting.backoff.label} now`,
      }),
    ).toBeVisible();
  });

  it("says what each error kind means, with the Mac that ran it", async () => {
    const { db, seed } = researchSetup();
    renderApp(ACTIVITY, db);
    const table = await tasksTable();
    for (const kind of STUDIO_ERROR_KINDS) {
      const task = seed.tasks.failed[kind];
      const row = rowOf(table, task.id);
      expect(row).toHaveTextContent(taskFailureText(task, "tiktok"));
      expect(within(row).getByText(kind, { selector: "code" })).toBeVisible();
      expect(within(row).getByRole("button", { name: "Mac mini" })).toBeVisible();
    }
    expect(rowOf(table, seed.tasks.failed.login_required.id)).toHaveTextContent(
      "This post needs a login. Loomcast never uses your accounts.",
    );
    expect(rowOf(table, seed.tasks.failed.engine_missing.id)).toHaveTextContent(
      "Mac mini is missing the breakdown engine (cm analyze setup).",
    );
  });

  it("shows running tasks with progress, and finished ones with warnings", async () => {
    const { db, seed } = researchSetup();
    renderApp(ACTIVITY, db);
    const table = await tasksTable();
    const listing = rowOf(table, seed.tasks.listRunning.id);
    expect(listing).toHaveTextContent("Running · list 80/120");
    expect(within(listing).getByRole("link", { name: "@mildly.elsewhere (TikTok)" })).toBeVisible();
    expect(rowOf(table, seed.tasks.extractRunning.id)).toHaveTextContent(
      "Running · signature · 62%",
    );
    expect(rowOf(table, seed.tasks.succeededWithWarning.id)).toHaveTextContent(
      "Done2 warnings: The workspace is over its frames budget.",
    );
    expect(rowOf(table, seed.tasks.cancelled.id)).toHaveTextContent("Cancelled");
    // The Studio Macs strip sits above the table.
    expect(await screen.findByRole("list", { name: "Studio Macs" })).toBeVisible();
  });

  it("filters by status and kind", async () => {
    const { db, seed } = researchSetup();
    const { user } = renderApp(ACTIVITY, db);
    await tasksTable();
    const tasks = within(screen.getByRole("region", { name: /^Tasks/ }));
    await user.click(tasks.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Failed" }));
    await waitFor(async () =>
      expect(within(await tasksTable()).getAllByRole("row")).toHaveLength(
        STUDIO_ERROR_KINDS.length + 1,
      ),
    );
    await user.click(tasks.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "All" }));
    await user.click(tasks.getByRole("combobox", { name: "Kind" }));
    await user.click(await screen.findByRole("option", { name: "Listing" }));
    await waitFor(async () => {
      const ids = within(await tasksTable())
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.dataset.taskId);
      expect(ids.sort()).toEqual([seed.tasks.listRunning.id, seed.tasks.cancelled.id].sort());
    });
  });

  it("cancels a running task and retries a backed-off one now", async () => {
    const { db, seed, store } = researchSetup();
    const { user } = renderApp(ACTIVITY, db);
    const table = await tasksTable();
    await user.click(
      within(rowOf(table, seed.tasks.extractRunning.id)).getByRole("button", {
        name: `Cancel ${seed.tasks.extractRunning.label}`,
      }),
    );
    await waitFor(() =>
      expect(store.tasks.find((task) => task.id === seed.tasks.extractRunning.id)?.status).toBe(
        "cancelled",
      ),
    );
    await user.click(
      within(rowOf(await tasksTable(), seed.tasks.waiting.backoff.id)).getByRole("button", {
        name: /^Try .* now$/,
      }),
    );
    await waitFor(() =>
      expect(
        store.tasks.find((task) => task.id === seed.tasks.waiting.backoff.id)?.wait?.reason,
      ).toBe("busy"),
    );
  });

  it("explains an empty activity", async () => {
    const { db } = researchSetup({ empty: true });
    renderApp(ACTIVITY, db);
    expect(await screen.findByText("No research tasks yet")).toBeVisible();
    expect(screen.getByText("Nothing has happened yet")).toBeVisible();
    expect(screen.getByText(/breakouts, extractions, budgets reached/)).toBeVisible();
  });
});

function feedRegion() {
  return within(screen.getByRole("region", { name: /^Feed/ }));
}

describe("the activity feed", () => {
  it("tells what happened in sentences, grouped by day, newest first", async () => {
    const { db } = researchSetup({ now: Date.parse(NOW) });
    renderApp(ACTIVITY, db);
    const today = await screen.findByRole("region", { name: "Today" });
    const rows = within(today).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("@mildly.elsewhere refreshed on Mac mini");
    expect(rows[0]).toHaveTextContent("3 new posts, 27 updated, 1 breakout.");
    expect(rows[1]).toHaveTextContent(/Breakout on @mildly.elsewhere: .* its median/);
    // A breakout shows its post, which opens in the Posts tab's dialog.
    expect(
      within(rows[1] as HTMLElement).getByRole("link", { name: "Open the post" }),
    ).toHaveAttribute("href", expect.stringContaining("/research/posts?post="));
    expect(within(today).getByText(/Instagram asked the studio Mac to sign in/)).toBeVisible();
    expect(screen.getByRole("region", { name: "Yesterday" })).toBeVisible();
    expect(screen.getByText(/through the official API/)).toBeVisible();
    expect(screen.getByText(/@old.channel removed by Nadia Perera, with 42 posts/)).toBeVisible();
  });

  it("filters by kind", async () => {
    const { db } = researchSetup({ now: Date.parse(NOW) });
    const { user } = renderApp(ACTIVITY, db);
    await screen.findByRole("region", { name: "Today" });
    await user.click(feedRegion().getByRole("combobox", { name: "Kind" }));
    await user.click(await screen.findByRole("option", { name: "Breakouts" }));
    await waitFor(() =>
      expect(
        feedRegion()
          .getAllByRole("listitem")
          .map((row) => row.dataset.eventKind),
      ).toEqual(["breakout_detected"]),
    );
  });

  it("tells the day's ideas and links to them", async () => {
    const { db } = researchSetup({ now: Date.parse(NOW) });
    const { user } = renderApp(ACTIVITY, db);
    await screen.findByRole("region", { name: "Today" });
    await user.click(feedRegion().getByRole("combobox", { name: "Kind" }));
    await user.click(await screen.findByRole("option", { name: "Ideas" }));
    await waitFor(() =>
      expect(
        feedRegion()
          .getAllByRole("listitem")
          .map((row) => row.dataset.eventKind),
      ).toEqual(["ideas_generated"]),
    );
    const row = feedRegion().getByRole("listitem");
    expect(row).toHaveTextContent("3 ideas for today, refined");
    expect(row).toHaveTextContent("Top: “How a car engine works” (86, proven).");
    expect(within(row).getByRole("link", { name: "See the ideas" })).toHaveAttribute(
      "href",
      expect.stringMatching(/\/research\?day=2026-12-04$/),
    );
  });

  it("puts a new event at the top as it happens", async () => {
    const { db, workspace } = researchSetup({ now: Date.parse(NOW) });
    renderApp(ACTIVITY, db, [], { createEventSource: fakeStream(db).factory });
    await screen.findByRole("region", { name: "Today" });
    const event: ResearchEvent = {
      id: "f5364758-697a-4b8c-adde-0000000000ff",
      workspaceId: workspace.id,
      kind: "budget_hit",
      at: NOW,
      page: null,
      post: null,
      device: null,
      actor: null,
      taskId: null,
      data: { budget: "extractions", cap: 150, resetsAt: null },
    };
    publish(db, { type: "research.event.created", payload: { event } });
    await waitFor(() =>
      expect(feedRegion().getAllByRole("listitem")[0]).toHaveTextContent(
        "Today's extractions are used up (150)",
      ),
    );
  });

  it("words the ideas of a day: ranked, refined, run by hand or empty", () => {
    const ideas = (data: Record<string, unknown>, extra: Partial<ResearchEvent> = {}) =>
      eventText({
        id: "x",
        workspaceId: "w",
        kind: "ideas_generated",
        at: NOW,
        page: null,
        post: null,
        device: null,
        actor: null,
        taskId: null,
        data: {
          ideas: 5,
          day: "2026-12-04",
          runId: "f6475869-7a8b-4c9d-8eef-000000000001",
          trigger: "schedule",
          method: "rules",
          refining: true,
          top: { title: "How a nuclear power plant makes electricity", score: 91.6, type: "both" },
          ...data,
        },
        ...extra,
      });
    expect(ideas({})).toEqual({
      text: "5 ideas for today",
      detail:
        "Top: “How a nuclear power plant makes electricity” (92, proven + trending). A studio Mac refines them next.",
      tone: "good",
    });
    expect(
      ideas(
        { trigger: "manual", method: "model", refining: false, day: "2026-12-03" },
        {
          actor: { id: "u", name: "Nadia Perera" },
        },
      ),
    ).toMatchObject({
      text: "5 ideas for yesterday, refined",
      detail: expect.stringContaining("Run by Nadia Perera."),
    });
    expect(ideas({ ideas: 0, top: null, refining: false })).toEqual({
      text: "No ideas for today",
      detail: "Nothing in the niche broke out or trended.",
      tone: "neutral",
    });
    // An older shape still reads.
    expect(ideas({ day: undefined }).text).toBe("5 ideas ranked");
  });

  it("words a kind it does not know as a plain line", () => {
    const words = eventText({
      id: "x",
      workspaceId: "w",
      kind: "comments_read",
      at: NOW,
      page: null,
      post: null,
      device: null,
      actor: null,
      taskId: null,
      data: {},
    });
    expect(words).toEqual({ text: "Comments read", detail: null, tone: "neutral" });
  });

  it("groups by local day", () => {
    const now = Date.parse(NOW);
    const days = groupByDay([
      { at: "2026-12-04T11:00:00.000Z" },
      { at: "2026-12-04T09:00:00.000Z" },
      { at: "2026-12-03T09:00:00.000Z" },
      { at: "2026-11-20T09:00:00.000Z" },
    ]);
    expect(days.map((day) => day.events.length)).toEqual([2, 1, 1]);
    expect(dayLabel(days[0]?.at ?? "", now)).toBe("Today");
    expect(dayLabel(days[1]?.at ?? "", now)).toBe("Yesterday");
  });
});
