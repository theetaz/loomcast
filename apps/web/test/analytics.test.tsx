import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { addMetricsCapture, mockLivePost } from "@/mocks/analytics";
import { analyticsSetup, daysAgo } from "./support/analytics";
import { renderItem } from "./support/content-item";
import { recordRequests } from "./support/kb";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";

function tile(label: string) {
  const term = screen.getByText(label, { selector: "dt" });
  return term.parentElement as HTMLElement;
}

/** The cells of every body row of the table, as text. */
function tableRows(table: HTMLElement): string[][] {
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => Array.from(row.querySelectorAll("th, td"), (cell) => cell.textContent ?? ""));
}

const SLUG = "rust-in-60-seconds";
const BASE = `/w/${SLUG}/analytics`;

describe("analytics overview", () => {
  it("shows the headline figures, the trend per platform and the top posts", async () => {
    const { db, items } = analyticsSetup();
    renderApp(BASE, db);
    await screen.findByRole("heading", { name: "Views over time" }, { timeout: 5000 });

    expect(within(tile("Posts published")).getByText("4")).toBeInTheDocument();
    expect(within(tile("Total views")).getByText("8.6K")).toBeInTheDocument();
    expect(within(tile("Median views per post")).getByText("1.9K")).toBeInTheDocument();
    // (340 + 84 + 175 + 63) interactions over 8,600 views.
    expect(within(tile("Engagement rate")).getByText("7.7%")).toBeInTheDocument();

    // The chart is a picture with a name; its numbers are in a table behind it.
    const chart = screen.getByRole("region", { name: "Views over time" });
    expect(
      within(chart).getByRole("img", { name: /^Views over time: 8,600 views from 4 posts/ }),
    ).toBeInTheDocument();

    // Each platform's views and share, most viewed first.
    const channels = screen.getByRole("region", { name: "By channel" });
    expect(
      within(channels)
        .getAllByRole("listitem")
        .map((entry) => entry.textContent),
    ).toEqual([
      expect.stringMatching(/^Instagram6,500 views6\.5K2 posts76% of views/),
      expect.stringMatching(/^Threads1,200 views1\.2K1 post14% of views/),
      expect.stringMatching(/^Facebook900 views9001 post10% of views/),
    ]);

    const top = screen.getByRole("table", { name: "Top posts by views" });
    const rows = tableRows(top);
    expect(rows.map((row) => [row[1], row[2], row[4]])).toEqual([
      ["Borrowing basics", "Instagram", "4,000"],
      ["Moves explained", "Instagram", "2,500"],
      ["Borrowing basics", "Threads", "1,200"],
      ["Moves explained", "Facebook", "900"],
    ]);
    expect(within(top).getAllByRole("link", { name: "Borrowing basics" })[0]).toHaveAttribute(
      "href",
      `/w/${SLUG}/content/${items.borrowing.id}?from=analytics`,
    );
    expect(
      within(top).getByRole("link", { name: "Open “Moves explained” on Facebook" }),
    ).toHaveAttribute("href", expect.stringMatching(/^https:\/\/www\.facebook\.com\/reel\//));
  });

  it("lists every day of the range per platform in the chart's table", async () => {
    const { db } = analyticsSetup();
    renderApp(BASE, db);
    await screen.findByRole("heading", { name: "Views over time" }, { timeout: 5000 });
    const table = screen.getByRole("table", { name: "Views over time, per platform" });
    const header = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);
    expect(header).toEqual(["Day", "Facebook", "Instagram", "Threads", "Posts"]);
    const rows = tableRows(table);
    expect(rows).toHaveLength(30);
    // Each post counts on the day it went live: moves 3 days ago, borrowing 10 days ago.
    expect(rows.at(-4)?.slice(1)).toEqual(["900", "2,500", "0", "2"]);
    expect(rows.at(-11)?.slice(1)).toEqual(["0", "4,000", "1,200", "2"]);
    expect(rows.at(-1)?.slice(1)).toEqual(["0", "0", "0", "0"]);
  });

  it("switches the period with a segmented control", async () => {
    const { db } = analyticsSetup();
    const { user } = renderApp(BASE, db);
    await screen.findByRole("heading", { name: "Views over time" }, { timeout: 5000 });
    const period = screen.getByRole("radiogroup", { name: "Period" });
    expect(within(period).getByRole("radio", { name: "Last 30 days" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    const requests = recordRequests();
    await user.click(within(period).getByRole("radio", { name: "Last 90 days" }));
    await waitFor(() =>
      expect(within(period).getByRole("radio", { name: "Last 90 days" })).toHaveAttribute(
        "aria-checked",
        "true",
      ),
    );
    await waitFor(() =>
      expect(requests.some((request) => request.path === "/api/analytics/overview")).toBe(true),
    );
    // Weeks in the 90-day range.
    await waitFor(() =>
      expect(
        screen.getByRole("table", { name: "Views over time, per platform" }),
      ).toHaveTextContent(/Week of/),
    );
  });

  it("says when nothing went live in the range", async () => {
    const { db } = analyticsSetup();
    db.livePosts = [];
    const { user } = renderApp(BASE, db);
    expect(
      await screen.findByText("Nothing went live in this range", undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Views over time" })).not.toBeInTheDocument();

    const requests = recordRequests();
    await user.click(screen.getByRole("button", { name: "Show the last 12 months" }));
    await waitFor(() =>
      expect(requests.some((request) => request.path === "/api/analytics/overview")).toBe(true),
    );
  });

  it("asks for more data before drawing a trend without insights", async () => {
    const { db, items } = analyticsSetup();
    db.livePosts = [
      mockLivePost({ item: items.moves, platform: "instagram", publishedAt: daysAgo(0) }),
    ];
    renderApp(BASE, db);
    await screen.findByRole("heading", { name: "Views over time" }, { timeout: 5000 });
    expect(within(tile("Posts published")).getByText("1 waiting for insights")).toBeInTheDocument();
    expect(within(tile("Total views")).getByText("—")).toBeInTheDocument();
    expect(within(tile("Engagement rate")).getByText("—")).toBeInTheDocument();
    const chart = screen.getByRole("region", { name: "Views over time" });
    expect(within(chart).getByText("Not enough data yet")).toBeInTheDocument();
    expect(within(chart).queryByRole("img")).not.toBeInTheDocument();
    // A platform without views says so instead of showing a zero.
    expect(screen.getByRole("region", { name: "By channel" })).toHaveTextContent("No view data");
    expect(screen.getByRole("region", { name: "Best day to post" })).toHaveTextContent(
      "Not enough data yet",
    );
    expect(screen.getByRole("table", { name: "Top posts by views" })).toHaveTextContent(
      "Not measured yet",
    );
  });

  it("asks for the open workspace's posts only", async () => {
    const { db, workspace } = analyticsSetup();
    const requests = recordRequests();
    renderApp(BASE, db);
    await screen.findByRole("heading", { name: "Views over time" }, { timeout: 5000 });
    // The workspace is the page's; there is no workspace filter.
    expect(screen.queryByRole("combobox", { name: "Workspace" })).not.toBeInTheDocument();
    const overviews = requests.filter((request) => request.path === "/api/analytics/overview");
    expect(overviews.length).toBeGreaterThan(0);
    expect(overviews.every((request) => request.query.get("workspaceId") === workspace.id)).toBe(
      true,
    );
  });
});

describe("series analytics", () => {
  it("draws views and watch time per post, by publish date", async () => {
    const { db, series } = analyticsSetup();
    renderApp(`${BASE}/series/${series.id}`, db);
    expect(
      await screen.findByRole("heading", { name: "Ownership basics", level: 1 }, { timeout: 5000 }),
    ).toBeInTheDocument();
    await screen.findByRole("heading", { name: "Views per post" });
    expect(within(tile("Average watch time")).getByText("11.1 s")).toBeInTheDocument();

    const views = screen.getByRole("region", { name: "Views per post" });
    expect(
      within(views).getByRole("img", { name: /^Views per post: one bar per post, 4 posts/ }),
    ).toBeInTheDocument();
    const rows = tableRows(within(views).getByRole("table", { name: "Views per post" }));
    expect(rows.map(([title, platform, , value]) => `${title}: ${value}, ${platform}`)).toEqual([
      "Borrowing basics: 4,000 views, Instagram",
      "Borrowing basics: 1,200 views, Threads",
      "Moves explained: 2,500 views, Instagram",
      "Moves explained: 900 views, Facebook",
    ]);

    const watch = screen.getByRole("region", { name: "Average watch time per post" });
    // Threads reports no watch time: its post says so rather than drawing a zero.
    const watchRows = tableRows(
      within(watch).getByRole("table", { name: "Average watch time per post" }),
    );
    expect(watchRows[0]?.slice(1)).toEqual(["Instagram", expect.any(String), "12.5 s"]);
    expect(watchRows[1]?.slice(1)).toEqual(["Threads", expect.any(String), "Not reported"]);
    expect(
      within(watch).getByRole("img", { name: /one bar per post, 3 posts with a value/ }),
    ).toBeInTheDocument();
  });

  it("switches the series period with a segmented control", async () => {
    const { db, series } = analyticsSetup();
    const { user } = renderApp(`${BASE}/series/${series.id}`, db);
    await screen.findByRole("heading", { name: "Views per post" }, { timeout: 5000 });
    const period = screen.getByRole("radiogroup", { name: "Period" });
    expect(within(period).getByRole("radio", { name: "All time" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    const requests = recordRequests();
    await user.click(within(period).getByRole("radio", { name: "Last 90 days" }));
    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.path === `/api/analytics/series/${series.id}` && request.query.has("from"),
        ),
      ).toBe(true),
    );
  });

  it("shows an empty state for a series that never went live", async () => {
    const { db, series } = analyticsSetup();
    db.livePosts = [];
    renderApp(`${BASE}/series/${series.id}`, db);
    expect(
      await screen.findByText("Nothing from this series went live yet", undefined, {
        timeout: 5000,
      }),
    ).toBeInTheDocument();
  });

  it("needs two measured posts before drawing bars", async () => {
    const { db, series, posts } = analyticsSetup();
    db.livePosts = [posts.borrowingInstagram, posts.borrowingThreads];
    renderApp(`${BASE}/series/${series.id}`, db);
    const watch = await screen.findByRole(
      "region",
      { name: "Average watch time per post" },
      { timeout: 5000 },
    );
    expect(within(watch).getByText("Not enough data yet")).toBeInTheDocument();
    expect(within(watch).getByText(/Threads doesn't report it/)).toBeInTheDocument();
    const views = screen.getByRole("region", { name: "Views per post" });
    expect(within(views).queryByText("Not enough data yet")).not.toBeInTheDocument();
  });
});

describe("item analytics card", () => {
  it("shows the latest metrics, sparklines, capture times and the post link", async () => {
    const { db, items, posts } = analyticsSetup();
    const { user } = renderItem(db, items.borrowing.id);
    const card = await screen.findByRole("region", { name: "Performance" }, { timeout: 5000 });
    expect(within(card).getByText(/^2 live posts · 5\.2K views/)).toBeInTheDocument();
    const instagram = within(card).getByRole("radio", { name: /Instagram/ });
    expect(instagram).toHaveAttribute("aria-checked", "true");

    const metrics = within(card).getByText("Views", { selector: "dt" })
      .parentElement as HTMLElement;
    expect(within(metrics).getByText("4K")).toBeInTheDocument();
    expect(within(metrics).getByRole("img", { name: "Views over 4 captures" })).toBeInTheDocument();
    expect(
      tableRows(within(metrics).getByRole("table", { name: "Views by capture" })),
    ).toHaveLength(4);
    expect(within(card).getByText("Saves", { selector: "dt" }).parentElement).toHaveTextContent(
      "Not enough data yet",
    );
    expect(within(card).getByText(/Captured/)).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Open on Instagram/ })).toHaveAttribute(
      "href",
      posts.borrowingInstagram.post.permalink,
    );

    await user.click(within(card).getByRole("radio", { name: /Threads/ }));
    expect(within(card).getByRole("link", { name: /Open on Threads/ })).toBeInTheDocument();
    expect(
      within(card).getByText("Avg. watch time", { selector: "dt" }).parentElement,
    ).toHaveTextContent("Not reported");

    await user.click(within(card).getByRole("tab", { name: "Table" }));
    const table = within(card).getByRole("table", { name: "Threads insights captures" });
    const rows = tableRows(table);
    expect(rows).toHaveLength(2);
    // Newest capture first; the table prints full counts.
    expect(rows[0]?.slice(1, 3)).toEqual(["1,200", "60"]);
  });

  it("refetches when a post gets a new capture", async () => {
    const { db, items, posts } = analyticsSetup();
    const stream = fakeStream(db);
    renderApp(`/w/${SLUG}/content/${items.moves.id}`, db, [], {
      createEventSource: stream.factory,
    });
    const card = await screen.findByRole("region", { name: "Performance" }, { timeout: 5000 });
    const views = () =>
      within(card).getByText("Views", { selector: "dt" }).parentElement as HTMLElement;
    expect(within(views()).getByText("2.5K")).toBeInTheDocument();
    act(() => {
      addMetricsCapture(db, posts.movesInstagram.post.postId, { views: 3_100 });
    });
    await waitFor(() => expect(within(views()).getByText("3.1K")).toBeInTheDocument());
    expect(within(card).getByRole("radio", { name: /Instagram/ })).toHaveTextContent("3.1K");
  });

  it("explains a published video without live posts", async () => {
    const { db, items } = analyticsSetup();
    db.livePosts = db.livePosts.filter((live) => live.post.itemId !== items.moves.id);
    renderItem(db, items.moves.id);
    expect(
      await screen.findByText("No live posts to measure", undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
  });

  it("does not ask for analytics on items that never went live", async () => {
    const { db, items } = analyticsSetup();
    const requests = recordRequests();
    renderItem(db, items.draft.id);
    await screen.findByRole("heading", { name: items.draft.title }, { timeout: 5000 });
    expect(screen.queryByRole("region", { name: "Performance" })).not.toBeInTheDocument();
    expect(requests.some((request) => request.path.startsWith("/api/analytics"))).toBe(false);
  });

  it("waits for the first capture of a fresh post", async () => {
    const { db, items } = analyticsSetup();
    db.livePosts = [
      mockLivePost({
        item: items.moves,
        platform: "instagram",
        publishedAt: new Date().toISOString(),
      }),
    ];
    renderItem(db, items.moves.id);
    const card = await screen.findByRole("region", { name: "Performance" }, { timeout: 5000 });
    expect(within(card).getByText("Not enough data yet")).toBeInTheDocument();
    expect(within(card).getByText(/The first insights arrive/)).toBeInTheDocument();
  });
});
