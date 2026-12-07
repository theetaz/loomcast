import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseSubreddits } from "@/features/research/ideas/IdeaSettingsDialog";
import { passesFilters } from "@/features/research/ideas/IdeasTab";
import { ideaBrief } from "@/features/research/ideas/StartFromIdea";
import { dayLabel, ideaNumbers, sourceLine, trendLine } from "@/features/research/ideas/words";
import { mockIdeasOf } from "@/mocks/research-ideas-handlers";
import { mockStudioOf } from "@/mocks/studio-handlers";
import { currentPath, renderApp } from "./support/render";
import { researchBase, researchSetup } from "./support/research";

function cards() {
  return screen.getAllByRole("article");
}

describe("idea words", () => {
  it("names days, numbers and sources", () => {
    expect(dayLabel("2026-12-07", "2026-12-07")).toBe("Today");
    expect(dayLabel("2026-12-06", "2026-12-07")).toBe("Yesterday");
    expect(dayLabel("2026-12-01", "2026-12-07")).toBe("Tue 1 Dec");
    const stats = {
      pages: 7,
      posts: 9,
      views: 26_000_000,
      bestOutlier: 236.4,
      platforms: [],
      threads: 2,
      upvotes: 900,
      comments: 40,
      bestPerHour: 120.6,
    };
    expect(ideaNumbers({ stats })).toEqual([
      "7 pages",
      "26M views",
      "best 236×",
      "2 threads",
      "121/h",
    ]);
    expect(trendLine({ day: "2026-12-07", firstSeenOn: "2026-12-05", daysTrending: 3 })).toBe(
      "3 days in a row",
    );
    expect(trendLine({ day: "2026-12-07", firstSeenOn: "2026-12-07", daysTrending: 1 })).toBe(
      "New today",
    );
    expect(
      sourceLine("Reddit", { ok: false, read: 0, kept: 0, error: "Reddit rate limited" }),
    ).toBe("Reddit: Reddit rate limited");
    expect(sourceLine("Hacker News", { ok: true, read: 108, kept: 3, error: null })).toBe(
      "Hacker News 108 read, 3 kept",
    );
  });

  it("filters by kind and status, and reads subreddit lists", () => {
    expect(passesFilters({ type: "both", status: "new" }, "trending", "open")).toBe(true);
    expect(passesFilters({ type: "proven", status: "new" }, "trending", "open")).toBe(false);
    expect(passesFilters({ type: "trending", status: "dismissed" }, "all", "open")).toBe(false);
    expect(passesFilters({ type: "trending", status: "made" }, "all", "shortlisted")).toBe(true);
    expect(parseSubreddits("r/science, askscience\n/r/space space bad-name!")).toEqual({
      names: ["science", "askscience", "space"],
      invalid: ["bad-name!"],
    });
  });
});

describe("the Ideas tab", () => {
  it("opens Research on today's ideas, best first, with their evidence", async () => {
    const { db } = researchSetup();
    renderApp(researchBase, db);

    await screen.findByRole("heading", { name: "How a car engine works", level: 3 });
    expect(cards().map((card) => card.getAttribute("data-type"))).toEqual([
      "both",
      "trending",
      "proven",
    ]);
    const top = cards()[0] as HTMLElement;
    expect(within(top).getByText("Proven + trending")).toBeVisible();
    expect(within(top).getByText("86")).toBeVisible();
    expect(within(top).getByRole("list", { name: "Posts that broke out" })).toBeVisible();
    expect(within(top).getByRole("link", { name: "How does a car engine start?" })).toHaveAttribute(
      "href",
      expect.stringContaining("reddit.com"),
    );
    const strip = screen.getByRole("region", { name: "Today's run" });
    expect(within(strip).getByText(/Ranked and refined on a studio Mac/)).toBeVisible();
    expect(within(strip).getByText("Reddit 412 read, 6 kept")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Your niche" })).not.toBeInTheDocument();

    await screen.getByRole("button", { name: "Why 86" }).click();
    expect(await screen.findByRole("list", { name: "Why 86" })).toHaveTextContent(
      "3 pages broke out with it",
    );
  });

  it("filters to trending ideas", async () => {
    const { db } = researchSetup();
    const { user } = renderApp(researchBase, db);
    await screen.findByRole("heading", { name: "How a car engine works", level: 3 });
    await user.click(screen.getByRole("radio", { name: "Trending" }));
    expect(cards().map((card) => card.getAttribute("data-type"))).toEqual(["both", "trending"]);
  });

  it("shortlists and dismisses an idea", async () => {
    const { db, workspace } = researchSetup();
    const { user } = renderApp(researchBase, db);
    await screen.findByRole("heading", { name: "How a car engine works", level: 3 });

    await user.click(within(cards()[1] as HTMLElement).getByRole("button", { name: "Shortlist" }));
    await waitFor(() =>
      expect(
        within(cards()[1] as HTMLElement).getByText("Shortlisted", { selector: "span" }),
      ).toBeVisible(),
    );
    await user.click(within(cards()[2] as HTMLElement).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(cards()).toHaveLength(2));
    const statuses = mockIdeasOf(db)
      .ideas.filter((idea) => idea.workspaceId === workspace.id)
      .map((idea) => idea.status);
    expect(statuses).toEqual(["new", "shortlisted", "dismissed"]);
  });

  it("starts a Studio project from an idea", async () => {
    const { db, workspace } = researchSetup();
    const { user, router } = renderApp(researchBase, db);
    await screen.findByRole("heading", { name: "How a car engine works", level: 3 });

    await user.click(
      within(cards()[0] as HTMLElement).getByRole("button", { name: "Start a Studio project" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Start a Studio project" });
    expect(within(dialog).getByLabelText("Title")).toHaveValue("How a car engine works");
    expect(within(dialog).getByLabelText("Brief")).toHaveValue(
      ideaBrief(mockIdeasOf(db).ideas[0] as never),
    );
    await user.click(within(dialog).getByRole("button", { name: "Start the project" }));

    await waitFor(() =>
      expect(currentPath(router)).toMatch(new RegExp(`/w/${workspace.slug}/studio/projects/`)),
    );
    expect(mockStudioOf(db).projects.map((project) => project.title)).toContain(
      "How a car engine works",
    );
  });

  it("opens the day its address names, as the Activity feed links it", async () => {
    const { db } = researchSetup();
    const { user, router } = renderApp(`${researchBase}?day=2026-12-01`, db);
    expect(await screen.findByText("No ideas were collected on Tue 1 Dec")).toBeVisible();
    expect(screen.queryAllByRole("article")).toHaveLength(0);

    await user.click(screen.getByRole("combobox", { name: "Day" }));
    await user.click(await screen.findByRole("option", { name: /Today/ }));
    await screen.findByRole("heading", { name: "How a car engine works", level: 3 });
    expect(router.state.location.search).toEqual({});
  });

  it("explains an empty day and how ideas will appear", async () => {
    const { db } = researchSetup({ empty: true });
    renderApp(researchBase, db);
    expect(await screen.findByText("Today's ideas haven't been collected yet")).toBeVisible();
    expect(screen.getByText(/Ideas come from two places/)).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Run now" }).length).toBeGreaterThan(0);
  });
});
