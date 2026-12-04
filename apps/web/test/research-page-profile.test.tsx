import { RESEARCH_PAGE_STATUSES } from "@loomcast/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  breakoutCountText,
  followersChart,
  isMarked,
  scheduleCaption,
  typicalGapText,
} from "@/features/research/page/numbers";
import { followersChangeText } from "@/features/research/page/PageProfile";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { researchBase, researchSetup } from "./support/research";

const NOW = "2026-12-04T12:00:00.000Z";
const pagePath = (id: string) => `${researchBase}/pages/${id}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("profile numbers", () => {
  it("words the tiles' second lines", () => {
    expect(breakoutCountText(0.23)).toBe("7 of 30 at 3× or more");
    expect(breakoutCountText(null)).toBeNull();
    expect(typicalGapText(52)).toBe("typical gap 2.2 days");
    expect(typicalGapText(9)).toBe("typical gap 9 hours");
    expect(followersChangeText(14_000)).toBe("+14K in 30 days");
    expect(followersChangeText(-1_200)).toBe("−1.2K in 30 days");
  });

  it("says when a page posts most and does best", () => {
    const { seed } = researchSetup();
    expect(scheduleCaption(seed.schedule)).toBe(
      "Most posts: Tue and Thu, 18:00 to 20:00. Best results: Sat 09:00.",
    );
    expect(scheduleCaption(seed.scheduleWithoutTimes)).toBe("No posts with times yet.");
    expect(isMarked({ posts: 3, medianOutlier: 3.4 })).toBe(true);
    expect(isMarked({ posts: 3, medianOutlier: 1.9 })).toBe(false);
    expect(isMarked({ posts: 0, medianOutlier: 5 })).toBe(false);
  });

  it("lays followers and weekly posts on one time axis", () => {
    const { seed } = researchSetup();
    const chart = followersChart(seed.history);
    expect(chart?.line).toHaveLength(12);
    expect(chart?.bars).toHaveLength(12);
    // Oldest at the left edge, newest at the right; the line rises with followers.
    expect(chart?.line[0]?.x).toBe(44);
    expect(chart?.line.at(-1)?.x).toBe(510);
    expect((chart?.line[0]?.y ?? 0) > (chart?.line.at(-1)?.y ?? 0)).toBe(true);
    expect(followersChart({ ...seed.history, snapshots: seed.history.snapshots.slice(0, 1) })).toBe(
      null,
    );
  });
});

describe("page profile", () => {
  it("shows who the page is, its numbers, followers and when it posts", async () => {
    const { db, seed } = researchSetup();
    renderApp(pagePath(seed.pages.tiktok.id), db);

    expect(
      await screen.findByRole("heading", { name: "@mildly.elsewhere", level: 1 }),
    ).toBeVisible();
    expect(screen.getByText("How a hole becomes a… new one every Tuesday.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open on TikTok" })).toHaveAttribute(
      "href",
      seed.pages.tiktok.profileUrl,
    );
    expect(screen.getByText("Mac mini · listed 4 days ago")).toBeVisible();
    expect(screen.getByText("Refresh: weekly")).toBeVisible();
    expect(screen.getByText("Extract: breakouts")).toBeVisible();
    const crumbs = screen.getByRole("navigation", { name: /breadcrumb/i });
    await waitFor(() => expect(crumbs).toHaveTextContent(/Research.*Pages.*@mildly\.elsewhere/));

    const stats = document.querySelector("[data-slot='profile-stats']") as HTMLElement;
    const tile = (label: string) =>
      within(stats).getByText(label).closest("[data-slot='stat-tile']") as HTMLElement;
    expect(tile("Followers")).toHaveTextContent("412,000+14K in 30 days");
    expect(tile("Posts a week")).toHaveTextContent("2.5typical gap 2.2 days");
    expect(tile("Median views")).toHaveTextContent("17Klast 30 posts");
    expect(tile("Breakout rate")).toHaveTextContent("23%7 of 30 at 3× or more");

    const followers = screen.getByRole("region", { name: "Followers and posts" });
    expect(within(followers).getByText(/^History starts /)).toBeVisible();
    expect(within(followers).getByRole("img")).toHaveAccessibleName(
      "Followers went from 340,000 to 411,500 over 12 snapshots.",
    );
    expect(
      within(followers).getByRole("table", { name: "Followers at each snapshot" }),
    ).toBeInTheDocument();

    const when = screen.getByRole("region", { name: "When they post" });
    expect(within(when).getByText("Asia/Colombo · 28 posts")).toBeVisible();
    const heatmap = within(when).getByRole("table", {
      name: "Posts by weekday and hour, Asia/Colombo",
    });
    expect(within(heatmap).getAllByRole("row")).toHaveLength(8);
    const tue = within(heatmap).getByRole("cell", { name: "Tue 18:00: 6 posts, median 1.1×" });
    expect(tue).toHaveAttribute("data-level", "4");
    expect(tue).not.toHaveAttribute("data-mark");
    expect(
      within(heatmap).getByRole("cell", { name: "Sat 09:00: 3 posts, median 3.4×" }),
    ).toHaveAttribute("data-mark");
    expect(within(heatmap).getByRole("cell", { name: "Mon 03:00: no posts" })).toHaveAttribute(
      "data-level",
      "0",
    );
    expect(
      within(when).getByText("Most posts: Tue and Thu, 18:00 to 20:00. Best results: Sat 09:00."),
    ).toBeVisible();
  });

  it("explains a source without posting times and its limits", async () => {
    const { db, seed } = researchSetup();
    renderApp(pagePath(seed.pages.instagramLimited.id), db);
    const when = await screen.findByRole("region", { name: "When they post" });
    expect(
      await within(when).findByText("Instagram gave no posting times for this page."),
    ).toBeVisible();
    expect(
      within(when).getByRole("link", { name: "Connect an Instagram professional account" }),
    ).toBeVisible();
    expect(within(when).getByRole("link", { name: "Extract its posts" })).toHaveAttribute(
      "href",
      `${researchBase}/posts?pageId=${seed.pages.instagramLimited.id}`,
    );
    expect(within(when).queryByRole("table")).not.toBeInTheDocument();
    expect(
      screen.getByText("Limited source: 12 newest posts and 12 newest reels, no dates."),
    ).toHaveAttribute("role", "note");
  });

  it("says when history starts before there is a line", async () => {
    const { db, seed } = researchSetup();
    renderApp(pagePath(seed.pages.neverListed.id), db);
    const followers = await screen.findByRole("region", { name: "Followers and posts" });
    expect(await within(followers).findAllByText("No history yet")).not.toHaveLength(0);
    expect(screen.getByText("Not listed yet")).toBeVisible();
  });

  it("names a failed listing and an archived page", async () => {
    const { db, seed } = researchSetup();
    const first = renderApp(pagePath(seed.pages.listFailed.id), db);
    expect(
      await screen.findByText("The last listing failed: X answered 429 three times."),
    ).toBeVisible();
    first.unmount();
    renderApp(pagePath(seed.pages.archived.id), db);
    expect(
      await screen.findByText("Archived: its data is kept and it is never refreshed."),
    ).toBeVisible();
    expect(RESEARCH_PAGE_STATUSES).toContain("archived");
  });

  it("pins the judged part of relevance with the slider", async () => {
    const { db, seed, store } = researchSetup();
    const requests = recordRequests();
    const { user } = renderApp(pagePath(seed.pages.tiktok.id), db);
    await user.click(await screen.findByRole("button", { name: "Relevance 91: show its parts" }));
    const popover = await screen.findByRole("dialog");
    expect(within(popover).getByText("Keywords").nextSibling?.nextSibling).toHaveTextContent("88");
    const slider = within(popover).getByRole("slider", { name: "Your judgement" });
    fireEvent.change(slider, { target: { value: "100" } });
    expect(within(popover).getByText(/Relevance becomes 92/)).toBeVisible();
    await user.click(within(popover).getByRole("button", { name: "Pin" }));
    await waitFor(() =>
      expect(store.pages.find((page) => page.id === seed.pages.tiktok.id)?.relevancePinned).toBe(
        true,
      ),
    );
    expect(requests.find((request) => request.method === "PATCH")?.body).toEqual({ judged: 1 });
    expect(
      await screen.findByRole("button", { name: "Relevance 92: show its parts" }),
    ).toBeVisible();
  });

  it("keeps the two history cards level", async () => {
    const { db, seed } = researchSetup();
    renderApp(pagePath(seed.pages.tiktok.id), db);
    await screen.findByRole("region", { name: "When they post" });
    expect(document.querySelector("[data-slot='profile-history']")).toHaveClass(
      "items-stretch",
      "lg:grid-cols-2",
    );
    expect(screen.getByRole("region", { name: "Followers and posts" })).toHaveClass("h-full");
    expect(screen.getByRole("region", { name: "When they post" })).toHaveClass("h-full");
  });

  it("says when a page isn't in Research", async () => {
    const { db } = researchSetup();
    renderApp(pagePath("0b1c2d3e-4f50-4612-8a7b-9c0d1e2f3a4b"), db);
    expect(await screen.findByText("This page isn't in Research")).toBeVisible();
  });
});
