import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_POSTS_FILTER,
  filterFromSearch,
  PostsSearchSchema,
  postsQuery,
  searchFromFilter,
} from "@/features/research/posts/search";
import { mockResearchPost } from "@/mocks/research";
import { recordRequests } from "./support/kb";
import { currentPath, renderApp } from "./support/render";
import { pagesListHandler, postsPath, researchPostsSetup } from "./support/research-posts";

const NOW = "2026-12-04T12:00:00.000Z";

beforeEach(() => {
  // Only the clock is fixed; timers stay real for the router, MSW and user-event.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("posts filters in the address", () => {
  it("turn every filter into the address and back", () => {
    const filter = {
      q: "tunnel",
      platform: "tiktok",
      pageId: "f2031425-3647-4859-9aab-000000000001",
      kind: "reel",
      outlier: 3,
      since: "30d",
      extracted: "yes",
      sort: "outlier",
    } as const;
    const search = searchFromFilter(filter, { view: "grid", size: 50 });
    expect(search).toEqual({ view: "grid", size: 50, ...filter });
    // The router hands numbers back as numbers and strings as strings.
    expect(filterFromSearch(PostsSearchSchema.parse(search))).toEqual(filter);
    // Defaults stay out of the address.
    expect(searchFromFilter(EMPTY_POSTS_FILTER)).toEqual({});
  });

  it("drops a bad value rather than failing the page", () => {
    expect(
      PostsSearchSchema.parse({
        platform: "myspace",
        outlier: 4,
        since: "2y",
        pageId: "nope",
        size: 7,
        extracted: "maybe",
      }),
    ).toEqual({
      platform: undefined,
      outlier: undefined,
      since: undefined,
      pageId: undefined,
      size: undefined,
      extracted: undefined,
      q: undefined,
      kind: undefined,
      sort: undefined,
      view: undefined,
    });
    expect(PostsSearchSchema.parse({ outlier: "10", q: 2026 })).toMatchObject({
      outlier: 10,
      q: "2026",
    });
  });

  it("asks the server for the filter with breakouts as a minimum outlier", () => {
    const now = Date.parse(NOW);
    expect(
      postsQuery({ ...EMPTY_POSTS_FILTER, outlier: 3, since: "7d", extracted: "no" }, 25, now),
    ).toEqual({
      limit: 25,
      sort: "recent",
      minOutlier: 3,
      since: "2026-11-27T00:00:00.000Z",
      extracted: "false",
    });
    expect(postsQuery(EMPTY_POSTS_FILTER, 10, now)).toEqual({ limit: 10, sort: "recent" });
  });
});

describe("posts list", () => {
  it("lists every post with its numbers and extraction state", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    renderApp(postsPath, db, [pagesListHandler(Object.values(seed.pages))]);

    const table = await screen.findByRole("table", { name: "Posts" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(10);

    const done = rows.find((row) => row.dataset.postId === seed.posts.done.id);
    expect(done).toBeDefined();
    const doneRow = within(done as HTMLElement);
    expect(doneRow.getByRole("link", { name: "How a hole becomes a tunnel" })).toHaveAttribute(
      "href",
      `${postsPath}/${seed.posts.done.id}`,
    );
    expect(doneRow.getByText("47×")).toHaveAttribute("data-breakout");
    expect(doneRow.getByText("801K")).toBeVisible();
    expect(doneRow.getByText("Breakdown")).toBeVisible();

    const state = (key: keyof typeof seed.posts) =>
      within(rows.find((row) => row.dataset.postId === seed.posts[key].id) as HTMLElement);
    expect(state("listedOnly").getByText("Listed only")).toBeVisible();
    expect(state("listedOnly").getByText("1.2×")).not.toHaveAttribute("data-breakout");
    expect(state("queued").getByText("Queued")).toBeVisible();
    expect(state("extracting").getByText("Extracting")).toBeVisible();
    expect(state("failedLogin").getByText("Login needed")).toBeVisible();
    expect(state("failedNetwork").getByText("Failed")).toBeVisible();
    expect(state("image").getByText("Not a video")).toBeVisible();
    expect(screen.getByText("10 posts")).toBeVisible();
  });

  it("shows the same posts as cover cards", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const { user, router } = renderApp(postsPath, db, [
      pagesListHandler(Object.values(seed.pages)),
    ]);
    await screen.findByRole("table", { name: "Posts" });

    await user.click(screen.getByRole("radio", { name: "Grid" }));
    const grid = await screen.findByRole("list", { name: "Posts" });
    expect(within(grid).getAllByRole("listitem")).toHaveLength(10);
    expect(currentPath(router)).toBe(`${postsPath}?view=grid`);
    // Each card keeps a 4:5 cover box, with the stored frame or the kind's icon.
    const cards = within(grid).getAllByRole("listitem");
    for (const card of cards) {
      expect(card.querySelector("[data-slot=post-cover]")).toHaveClass("aspect-[4/5]");
    }
  });

  it("filters by platform, page and breakouts through the address", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const requests = recordRequests();
    const { user, router } = renderApp(postsPath, db, [
      pagesListHandler(Object.values(seed.pages)),
    ]);
    await screen.findByRole("table", { name: "Posts" });

    await user.click(screen.getByRole("combobox", { name: "Outlier" }));
    await user.click(await screen.findByRole("option", { name: "Breakouts (3× or more)" }));
    await waitFor(() => expect(currentPath(router)).toBe(`${postsPath}?outlier=3`));
    await waitFor(() =>
      expect(within(screen.getByRole("table", { name: "Posts" })).getAllByRole("row")).toHaveLength(
        1 + 7,
      ),
    );
    const listed = requests.filter((request) => request.path.endsWith("/research/posts"));
    expect(listed.at(-1)?.query.get("minOutlier")).toBe("3");

    await user.click(screen.getByRole("combobox", { name: "Page" }));
    await user.click(await screen.findByRole("option", { name: "@mildly.elsewhere · TikTok" }));
    await waitFor(() =>
      expect(currentPath(router)).toBe(`${postsPath}?pageId=${seed.pages.tiktok.id}&outlier=3`),
    );
    expect(
      requests
        .filter((request) => request.path.endsWith("/research/posts"))
        .at(-1)
        ?.query.get("pageId"),
    ).toBe(seed.pages.tiktok.id);

    // Another platform drops the page, which is on TikTok.
    await user.click(screen.getByRole("combobox", { name: "Platform" }));
    await user.click(await screen.findByRole("option", { name: "YouTube" }));
    await waitFor(() =>
      expect(currentPath(router)).toBe(`${postsPath}?platform=youtube&outlier=3`),
    );
    expect(await screen.findByText("No post matches")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(currentPath(router)).toBe(postsPath));
    await screen.findByText("10 posts");
  });

  it("searches captions, hooks and transcripts", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const { user, router } = renderApp(postsPath, db, [
      pagesListHandler(Object.values(seed.pages)),
    ]);
    await screen.findByRole("table", { name: "Posts" });
    await user.type(
      screen.getByRole("searchbox", { name: "Search captions, hooks and transcripts" }),
      "sideways",
    );
    await waitFor(() => expect(currentPath(router)).toBe(`${postsPath}?q=sideways`));
    // The hook of the done post and the transcript of the two extracted ones match.
    await waitFor(() =>
      expect(
        within(screen.getByRole("table", { name: "Posts" }))
          .getAllByRole("row")
          .slice(1)
          .map((row) => row.dataset.postId),
      ).toEqual(expect.arrayContaining([seed.posts.done.id, seed.posts.doneWithWarnings.id])),
    );
  });

  it("reads more posts with the server's cursor", async () => {
    const { db, seed, state } = researchPostsSetup(Date.parse(NOW));
    for (let n = 0; n < 12; n += 1) {
      state.posts.push(
        mockResearchPost(
          {
            id: `f3142536-4758-496a-8bbc-00000000a${String(n).padStart(3, "0")}`,
            accountId: seed.pages.tiktok.id,
            handle: seed.pages.tiktok.handle,
            platform: "tiktok",
            caption: `Older post ${n + 1}`,
            postedAt: `2026-10-${String(10 + n).padStart(2, "0")}T08:00:00.000Z`,
          },
          Date.parse(NOW),
        ),
      );
    }
    const { user } = renderApp(`${postsPath}?size=10`, db, [
      pagesListHandler(Object.values(seed.pages)),
    ]);
    const table = await screen.findByRole("table", { name: "Posts" });
    expect(within(table).getAllByRole("row")).toHaveLength(11);
    expect(screen.getByText("10 posts shown")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Show more posts" }));
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(21));
    await user.click(screen.getByRole("button", { name: "Show more posts" }));
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(23));
    expect(screen.queryByRole("button", { name: "Show more posts" })).not.toBeInTheDocument();
    expect(screen.getByText("22 posts")).toBeVisible();
  });

  it("explains where posts come from when there are none", async () => {
    const { db, state } = researchPostsSetup(Date.parse(NOW));
    state.posts = [];
    renderApp(postsPath, db, [pagesListHandler([])]);
    expect(await screen.findByText("No posts yet")).toBeVisible();
    expect(screen.getByRole("link", { name: "Go to Pages" })).toHaveAttribute(
      "href",
      "/w/unfolded/research/pages",
    );
  });
});
