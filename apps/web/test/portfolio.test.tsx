import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { mockLivePost } from "@/mocks/analytics";
import { mockChannel, mockPost } from "@/mocks/calendar";
import { mockContentItem } from "@/mocks/content";
import { createMockDb, type MockDb, mockWorkspace } from "@/mocks/db";
import { renderApp } from "./support/render";

// The "All workspaces" page against the mock API, which judges health with the contracts' rules.

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

function item(
  db: MockDb,
  workspaceId: string,
  title: string,
  state: "idea" | "review" | "scheduled" | "published",
) {
  const made = mockContentItem({ workspaceId, title, state });
  db.contentItems.push(made.item);
  db.contentVersions.push(...made.versions);
  return made.item;
}

/**
 * Maths posts on a planned schedule a week ahead with plenty of ideas; Cutaway had posts fail
 * this week and runs out tomorrow; Unfolded waits on a review; Minds Lab has nothing yet; Old is
 * archived.
 */
function portfolioDb() {
  const maths = mockWorkspace({ name: "Maths is Beautiful", slug: "maths" });
  const cutaway = mockWorkspace({ name: "Cutaway", slug: "cutaway" });
  const unfolded = mockWorkspace({ name: "Unfolded Science", slug: "unfolded" });
  const minds = mockWorkspace({ name: "Minds Lab", slug: "minds" });
  const old = mockWorkspace({ name: "Old page", slug: "old", status: "archived" });
  const db = createMockDb({ signedIn: true, workspaces: [maths, cutaway, unfolded, minds, old] });

  const channel = (workspaceId: string, displayName: string) => {
    const made = mockChannel({ workspaceId, platform: "instagram", displayName, status: "active" });
    db.channels.push(made);
    return made;
  };
  const mathsChannel = channel(maths.id, "Maths");
  const cutawayChannel = channel(cutaway.id, "Cutaway");
  channel(unfolded.id, "Unfolded");
  channel(minds.id, "Minds");

  for (let index = 0; index < 6; index += 1) {
    item(db, maths.id, `Maths idea ${index}`, "idea");
    item(db, cutaway.id, `Cutaway idea ${index}`, "idea");
    item(db, unfolded.id, `Unfolded idea ${index}`, "idea");
  }
  for (const [workspace, chan, views] of [
    [maths, mathsChannel, 4_000],
    [cutaway, cutawayChannel, 900],
  ] as const) {
    const done = item(db, workspace.id, `${workspace.name} hit`, "published");
    db.livePosts.push(
      mockLivePost({
        item: done,
        platform: "instagram",
        channelId: chan.id,
        publishedAt: iso(-2 * DAY),
        history: [
          {
            capturedAt: iso(-DAY),
            views,
            likes: null,
            comments: null,
            shares: null,
            saves: null,
            reach: null,
            avgWatchMs: null,
          },
        ],
      }),
    );
  }
  const unfoldedDone = item(db, unfolded.id, "Unfolded hit", "published");
  db.livePosts.push(
    mockLivePost({ item: unfoldedDone, platform: "instagram", publishedAt: iso(-3 * DAY) }),
  );

  const queued = item(db, maths.id, "Queued maths", "scheduled");
  db.posts.push(mockPost({ item: queued, channel: mathsChannel, scheduledAt: iso(7 * DAY) }));
  const soon = item(db, cutaway.id, "Soon", "scheduled");
  db.posts.push(mockPost({ item: soon, channel: cutawayChannel, scheduledAt: iso(20 * HOUR) }));
  // The portfolio shows the most recent failure first.
  const latestFailure = Date.now() - DAY;
  for (const [index, title] of ["Tank tracks", "Wheel spin", "Gear"].entries()) {
    const failing = item(db, cutaway.id, title, "scheduled");
    db.posts.push(
      mockPost({
        item: failing,
        channel: cutawayChannel,
        scheduledAt: new Date(latestFailure - index * HOUR).toISOString(),
        status: "failed",
        lastError: { code: "rate_limited", retryable: false, message: "Request limit reached" },
      }),
    );
  }
  item(db, unfolded.id, "Toast", "review");
  return db;
}

async function table() {
  return screen.findByRole("table", { name: /^Workspaces, sorted by/ }, { timeout: 5000 });
}

describe("all workspaces page", () => {
  it("sums every active workspace in four figures", async () => {
    renderApp("/workspaces", portfolioDb());

    const figures = await screen.findByLabelText("All workspaces, last 30 days", undefined, {
      timeout: 5000,
    });
    expect(figures).toHaveTextContent("Views4.9K");
    expect(figures).toHaveTextContent("Posts published3");
    expect(figures).toHaveTextContent("Ideas waiting18");
    expect(figures).toHaveTextContent("1 more waiting for approval");
    expect(
      screen.getByText(/3 of 4 workspaces are posting\. 2 need attention\./),
    ).toBeInTheDocument();
  });

  it("lists what needs a person, most urgent workspace first, each linking to its fix", async () => {
    renderApp("/workspaces", portfolioDb());

    const tasks = await screen.findByRole(
      "list",
      { name: "Tasks by workspace" },
      { timeout: 5000 },
    );
    const groups = within(tasks).getAllByRole("heading", { level: 3 });
    expect(groups.map((group) => group.textContent)).toEqual([
      expect.stringContaining("Cutaway"),
      expect.stringContaining("Unfolded Science"),
      expect.stringContaining("Minds Lab"),
    ]);
    const failed = within(tasks).getByRole("link", { name: /3 posts didn't publish/ });
    expect(failed).toHaveTextContent("“Tank tracks” on Instagram: Request limit reached");
    expect(failed.getAttribute("href")).toMatch(/^\/w\/cutaway\/calendar\?date=/);
    expect(within(tasks).getByRole("link", { name: /Review 1 item/ })).toHaveAttribute(
      "href",
      "/w/unfolded/review",
    );
    expect(within(tasks).getByRole("link", { name: /Nothing made yet/ })).toHaveAttribute(
      "href",
      "/w/minds/library",
    );
  });

  it("sends missed posts to the Review page's Missed posts tab", async () => {
    const db = portfolioDb();
    const maths = db.workspaces.find((workspace) => workspace.slug === "maths");
    const channel = db.channels.find((entry) => entry.workspaceId === maths?.id);
    if (!maths || !channel) throw new Error("expected the maths workspace and channel");
    const late = item(db, maths.id, "Too late", "scheduled");
    db.posts.push(mockPost({ item: late, channel, scheduledAt: iso(-DAY), status: "missed" }));
    renderApp("/workspaces", db);

    const tasks = await screen.findByRole(
      "list",
      { name: "Tasks by workspace" },
      { timeout: 5000 },
    );
    expect(within(tasks).getByRole("link", { name: /1 post missed its time/ })).toHaveAttribute(
      "href",
      "/w/maths/review?tab=missed",
    );
  });

  it("shows each workspace's health, output, schedule and ideas in a sortable table", async () => {
    const { user, router } = renderApp("/workspaces", portfolioDb());

    const grid = await table();
    const rows = within(grid).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("link")[0]?.textContent)).toEqual([
      "Cutaway",
      "Unfolded Science",
      "Maths is Beautiful",
      "Minds Lab",
    ]);
    const cutaway = rows[0] as HTMLElement;
    expect(within(cutaway).getByText("At risk")).toBeInTheDocument();
    expect(within(cutaway).getByRole("link", { name: "Cutaway" })).toHaveAttribute(
      "href",
      "/w/cutaway",
    );
    expect(cutaway).toHaveTextContent("Until");
    expect(within(rows[3] as HTMLElement).getByText("Not set up")).toBeInTheDocument();
    expect(
      within(rows[3] as HTMLElement).getByRole("link", { name: "Add the first idea" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Old page")).not.toBeInTheDocument();

    await user.click(within(grid).getByRole("button", { name: "Workspace" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ sort: "name" }));
    const sorted = within(await table())
      .getAllByRole("row")
      .slice(1);
    expect(sorted.map((row) => within(row).getAllByRole("link")[0]?.textContent)).toEqual([
      "Cutaway",
      "Maths is Beautiful",
      "Minds Lab",
      "Unfolded Science",
    ]);
  });

  it("keeps the period, the filter and archived workspaces in the address", async () => {
    const { user, router } = renderApp("/workspaces", portfolioDb());
    await table();

    await user.click(screen.getByRole("radio", { name: "Last 7 days" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ range: "7d" }));

    await user.click(screen.getByRole("radio", { name: "Needs attention" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ range: "7d", show: "attention" }),
    );
    const rows = within(await table())
      .getAllByRole("row")
      .slice(1);
    expect(rows).toHaveLength(2);

    await user.click(screen.getByRole("switch", { name: /Show archived/ }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        range: "7d",
        show: "attention",
        archived: true,
      }),
    );
  });

  it("shows an empty state with a way to start", async () => {
    renderApp("/workspaces", createMockDb({ signedIn: true }));

    expect(await screen.findByText("No workspaces yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New workspace" })).toHaveLength(2);
  });

  it("shows the error and retries", async () => {
    let fail = true;
    const db = portfolioDb();
    const { user } = renderApp("/workspaces", db, [
      http.get("*/api/portfolio", () =>
        fail
          ? HttpResponse.json({ error: { code: "internal", message: "Boom" } }, { status: 500 })
          : undefined,
      ),
    ]);

    expect(
      await screen.findByText("Couldn't load the workspaces", undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: /try again/i }));
    expect(await table()).toBeInTheDocument();
  });
});
