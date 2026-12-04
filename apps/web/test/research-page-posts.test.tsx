import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canExtract,
  extractOutcomeText,
  extractState,
  formatLength,
} from "@/features/research/page/post-words";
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

describe("post words", () => {
  it("words where extraction stands for every post state", () => {
    const { seed } = researchSetup();
    const { posts } = seed;
    const label = (key: keyof typeof posts) => extractState(posts[key]).label;
    expect(label("listedOnly")).toBe("Listed only");
    expect(label("queued")).toBe("Queued");
    expect(label("extracting")).toBe("Extracting");
    expect(label("done")).toBe("Breakdown");
    expect(label("doneWithWarnings")).toBe("Breakdown");
    expect(label("failedLogin")).toBe("Login needed");
    expect(label("failedNetwork")).toBe("Failed");
    expect(label("unavailable")).toBe("Removed, breakdown kept");
    expect(label("image")).toBe("Not a video");
    expect(label("carouselNoCover")).toBe("Not a video");
    expect(
      Object.entries(posts)
        .filter(([, post]) => canExtract(post))
        .map(([key]) => key),
    ).toEqual(["listedOnly", "failedLogin", "failedNetwork"]);
    expect(formatLength(71)).toBe("1:11");
    expect(
      extractOutcomeText([
        { videoId: "a", outcome: "queued", task: null },
        { videoId: "b", outcome: "queued", task: null },
        { videoId: "c", outcome: "already_done", task: null },
        { videoId: "d", outcome: "skipped", task: null },
      ]),
    ).toBe("2 queued · 1 already had a breakdown · 1 is not a video");
  });
});

describe("page breakouts, formats and posts", () => {
  it("shows breakouts as covers, best first, with stand-ins for missing covers", async () => {
    const { db, seed } = researchSetup();
    renderApp(pagePath(seed.pages.tiktok.id), db);
    const grid = await screen.findByRole("list", { name: "Breakouts" });
    const links = within(grid).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("aria-label")?.split(":")[0])).toEqual([
      "47× breakout",
      "12× breakout",
      "9.3× breakout",
      "6× breakout",
      "5.2× breakout",
      "4.4× breakout",
      "3.1× breakout",
    ]);
    expect(links[0]).toHaveAttribute("href", `${researchBase}/posts/${seed.posts.done.id}`);
    expect(links[0]).toHaveTextContent("If you dig a hole sideways");
    expect(links[0]?.querySelector("img")).toHaveAttribute("src", seed.posts.done.coverUrl);
    expect(links[3]?.querySelector("[data-slot='no-cover']")).toBeInTheDocument();
    expect(links[3]?.querySelector("img")).toBeNull();
  });

  it("shows formats and length side by side, level", async () => {
    const { db, seed } = researchSetup();
    renderApp(pagePath(seed.pages.tiktok.id), db);
    const formats = await screen.findByRole("list", { name: "Formats" });
    expect(
      within(formats)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Video73% · 1.4×", "Carousel19% · 0.7×", "Image8% · 0.4×"]);
    const length = screen.getByRole("list", { name: "Length" });
    expect(within(length).getAllByRole("listitem")[3]).toHaveTextContent("1 to 3 min31% · 2.1×");
    expect(document.querySelector("[data-slot='profile-shares']")).toHaveClass(
      "items-stretch",
      "md:grid-cols-2",
    );
    expect(screen.getByRole("region", { name: "Formats" })).toHaveClass("h-full");
    expect(screen.getByRole("region", { name: "Length" })).toHaveClass("h-full");
  });

  it("lists the page's posts and extracts one", async () => {
    const { db, seed, store } = researchSetup();
    const requests = recordRequests();
    const { user } = renderApp(pagePath(seed.pages.tiktok.id), db);
    const table = await screen.findByRole("table", { name: "Posts of this page" });
    const row = (id: string) =>
      within(table)
        .getAllByRole("row")
        .find((entry) => entry.dataset.postId === id) as HTMLElement;
    expect(within(row(seed.posts.failedLogin.id)).getByText("Login needed")).toHaveAttribute(
      "title",
      "TikTok shows a login wall for this post.",
    );
    expect(within(row(seed.posts.done.id)).getByText("Breakdown")).toBeVisible();
    expect(within(row(seed.posts.done.id)).queryByRole("button", { name: /^Extract/ })).toBeNull();
    expect(within(row(seed.posts.image.id)).getByText("Not a video")).toBeVisible();

    await user.click(
      within(row(seed.posts.listedOnly.id)).getByRole("button", { name: /^Extract/ }),
    );
    expect(await screen.findByText("1 queued")).toBeVisible();
    expect(requests.find((request) => request.path.endsWith("/posts/extract"))?.body).toEqual({
      videoIds: [seed.posts.listedOnly.id],
    });
    await waitFor(() =>
      expect(within(row(seed.posts.listedOnly.id)).getByText("Queued")).toBeVisible(),
    );
    expect(store.tasks.some((task) => task.postId === seed.posts.listedOnly.id)).toBe(true);
  });

  it("extracts every selected post at once", async () => {
    const { db, seed } = researchSetup();
    const requests = recordRequests();
    const { user } = renderApp(pagePath(seed.pages.tiktok.id), db);
    await screen.findByRole("table", { name: "Posts of this page" });
    expect(screen.getByText("Select posts to extract them together.")).toBeVisible();
    await user.click(
      screen.getByRole("checkbox", { name: "Select every post that can be extracted" }),
    );
    expect(screen.getByText("3 selected")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Extract selected" }));
    expect(await screen.findByText("3 queued")).toBeVisible();
    const body = requests.find((request) => request.path.endsWith("/posts/extract"))?.body as {
      videoIds: string[];
    };
    expect(new Set(body.videoIds)).toEqual(
      new Set([seed.posts.listedOnly.id, seed.posts.failedLogin.id, seed.posts.failedNetwork.id]),
    );
  });

  it("links the newest page report", async () => {
    const { db, seed } = researchSetup();
    renderApp(pagePath(seed.pages.tiktok.id), db);
    const report = await screen.findByRole("region", { name: "Report" });
    expect(
      await within(report).findByRole("link", { name: "Open the latest report" }),
    ).toHaveAttribute(
      "href",
      `${researchBase.replace("/research", "")}/kb/${seed.pageDetail.latestReportEntryId}`,
    );
  });
});
