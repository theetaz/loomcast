import { routes } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXTRACT_MAX, outcomeSummary, selectAll } from "@/features/research/posts/extract";
import { latestUpdate } from "@/features/research/posts/PostsList";
import {
  EMPTY_POSTS_FILTER,
  filterFromSearch,
  PostsSearchSchema,
  postsQuery,
  searchFromFilter,
} from "@/features/research/posts/search";
import { mockResearchPost, mockResearchTask } from "@/mocks/research";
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
      length: "15_30s",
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
        length: "forever",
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
      length: undefined,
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
    expect(postsQuery({ ...EMPTY_POSTS_FILTER, length: "30_60s" }, 10, now)).toEqual({
      limit: 10,
      sort: "recent",
      length: "30_60s",
    });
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
    const listed = requests.filter((request) => request.path.endsWith("/research/posts/paged"));
    expect(listed.at(-1)?.query.get("minOutlier")).toBe("3");

    await user.click(screen.getByRole("combobox", { name: "Page" }));
    await user.click(await screen.findByRole("option", { name: "@mildly.elsewhere · TikTok" }));
    await waitFor(() =>
      expect(currentPath(router)).toBe(`${postsPath}?pageId=${seed.pages.tiktok.id}&outlier=3`),
    );
    expect(
      requests
        .filter((request) => request.path.endsWith("/research/posts/paged"))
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

  it("filters by length bucket through the address", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const requests = recordRequests();
    const { user, router } = renderApp(postsPath, db, [
      pagesListHandler(Object.values(seed.pages)),
    ]);
    await screen.findByRole("table", { name: "Posts" });
    const expected = Object.values(seed.posts).filter(
      (post) => post.durationS !== null && post.durationS >= 60 && post.durationS < 180,
    ).length;

    await user.click(screen.getByRole("combobox", { name: "Length" }));
    await user.click(await screen.findByRole("option", { name: "1 to 3 min" }));
    await waitFor(() => expect(currentPath(router)).toBe(`${postsPath}?length=60_180s`));
    await waitFor(() =>
      expect(
        requests
          .filter((request) => request.path.endsWith("/research/posts/paged"))
          .at(-1)
          ?.query.get("length"),
      ).toBe("60_180s"),
    );
    expect(expected).toBeGreaterThan(0);
    await screen.findByText(new RegExp(`^${expected} posts?`));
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

  it("reads numbered pages the server counted, with the page in the address", async () => {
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
    const requests = recordRequests();
    const { user, router } = renderApp(`${postsPath}?size=10`, db, [
      pagesListHandler(Object.values(seed.pages)),
    ]);
    const table = await screen.findByRole("table", { name: "Posts" });
    expect(within(table).getAllByRole("row")).toHaveLength(11);
    expect(screen.getByText("22 posts")).toBeVisible();
    const pagination = screen.getByRole("navigation", { name: "Pagination, posts" });
    expect(within(pagination).getByText("1–10 of 22 posts")).toBeVisible();

    await user.click(
      within(pagination).getAllByRole("link", { name: "Last page, 3" })[0] as HTMLElement,
    );
    await waitFor(() => expect(currentPath(router)).toBe(`${postsPath}?size=10&page=3`));
    await waitFor(() =>
      expect(within(screen.getByRole("table", { name: "Posts" })).getAllByRole("row")).toHaveLength(
        3,
      ),
    );
    const paged = requests.filter((request) => request.path.endsWith("/research/posts/paged"));
    expect(paged.at(-1)?.query.get("page")).toBe("3");
    expect(paged.at(-1)?.query.get("pageSize")).toBe("10");

    // A new filter starts again at page 1.
    await user.click(screen.getByRole("combobox", { name: "Platform" }));
    await user.click(await screen.findByRole("option", { name: "TikTok" }));
    await waitFor(() => expect(currentPath(router)).toBe(`${postsPath}?size=10&platform=tiktok`));
  });

  it("says when the numbers were last read", async () => {
    const { db, seed, state } = researchPostsSetup(Date.parse(NOW));
    const at = new Date(Date.parse(NOW) - 12 * 60_000).toISOString();
    state.posts = state.posts.map((post) =>
      post.id === seed.posts.done.id ? { ...post, metricsAt: at } : { ...post, metricsAt: null },
    );
    renderApp(postsPath, db, [pagesListHandler(Object.values(seed.pages))]);
    await screen.findByRole("table", { name: "Posts" });
    expect(await screen.findByText(/^Last updated/)).toHaveTextContent(
      "Last updated 12 minutes ago",
    );
    expect(latestUpdate(null, [{ metricsAt: at }, { metricsAt: null }])).toBe(at);
    expect(latestUpdate(NOW, [{ metricsAt: at }])).toBe(NOW);
  });

  it("opens a post in a dialog from its title, and closes it from the keyboard", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const { user, router } = renderApp(postsPath, db, [
      pagesListHandler(Object.values(seed.pages)),
    ]);
    const table = await screen.findByRole("table", { name: "Posts" });
    const row = within(table)
      .getAllByRole("row")
      .find((candidate) => candidate.dataset.postId === seed.posts.done.id) as HTMLElement;
    await user.click(within(row).getByRole("link", { name: "How a hole becomes a tunnel" }));
    await waitFor(() =>
      expect(currentPath(router)).toBe(`${postsPath}?post=${seed.posts.done.id}`),
    );
    const dialog = await screen.findByRole("dialog", { name: "How a hole becomes a tunnel" });
    const inDialog = within(dialog);
    expect(await inDialog.findByRole("link", { name: /^Play on TikTok/ })).toHaveAttribute(
      "target",
      "_blank",
    );
    expect(inDialog.getByRole("link", { name: "Open original" })).toHaveAttribute(
      "href",
      seed.posts.done.url ?? "",
    );
    expect(inDialog.getByRole("link", { name: "Full post page" })).toHaveAttribute(
      "href",
      `${postsPath}/${seed.posts.done.id}`,
    );
    expect(inDialog.getByRole("link", { name: "@mildly.elsewhere" })).toBeVisible();
    expect(inDialog.getByText("Views")).toBeVisible();
    expect(inDialog.getByText(/the page's median/)).toBeVisible();
    expect(inDialog.getByRole("img", { name: /^Views over 6 readings/ })).toBeVisible();
    expect(inDialog.getByRole("button", { name: "Extract again" })).toBeVisible();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(currentPath(router)).toBe(postsPath));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens the dialog from the address and says when a post is gone", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    renderApp(`${postsPath}?post=f3142536-4758-496a-8bbc-0000000fffff`, db, [
      pagesListHandler(Object.values(seed.pages)),
    ]);
    expect(await screen.findByText("This post is gone")).toBeVisible();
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

function morePosts(
  seed: ReturnType<typeof researchPostsSetup>["seed"],
  count: number,
  caption = "Extra post",
) {
  return Array.from({ length: count }, (_, n) =>
    mockResearchPost(
      {
        id: `f3142536-4758-496a-8bbc-00000000b${String(n).padStart(3, "0")}`,
        accountId: seed.pages.tiktok.id,
        handle: seed.pages.tiktok.handle,
        platform: "tiktok",
        caption: `${caption} ${n + 1}`,
        postedAt: `2026-11-${String(1 + (n % 28)).padStart(2, "0")}T08:00:00.000Z`,
      },
      Date.parse(NOW),
    ),
  );
}

function rowOf(postId: string): HTMLElement {
  const row = screen.getAllByRole("row").find((candidate) => candidate.dataset.postId === postId);
  if (!row) throw new Error(`No row for ${postId}`);
  return row;
}

describe("extraction from the posts list", () => {
  it("words each outcome of a bulk extraction", () => {
    const task = mockResearchTask({ id: "t", workspaceId: "w", pageId: "p" });
    expect(
      outcomeSummary([
        { videoId: "a", outcome: "queued", task },
        { videoId: "b", outcome: "queued", task },
        { videoId: "c", outcome: "reused", task },
        { videoId: "d", outcome: "already_done", task: null },
        { videoId: "e", outcome: "skipped", task: null },
        { videoId: "f", outcome: "skipped", task: null },
      ]),
    ).toBe("2 queued · 1 already runs · 1 already has a breakdown · 2 skipped (not a video)");
  });

  it("selects at most 20 posts that can be extracted", () => {
    const { seed } = researchPostsSetup(Date.parse(NOW));
    const posts = [...Object.values(seed.posts), ...morePosts(seed, 25)];
    const picked = selectAll(posts, new Set([seed.posts.queued.id, seed.posts.done.id]));
    expect(picked).toHaveLength(EXTRACT_MAX);
    // A queued post cannot be asked for again; the done one can (it answers already_done).
    expect(picked[0]).toBe(seed.posts.done.id);
    expect(picked).not.toContain(seed.posts.queued.id);
    expect(picked).not.toContain(seed.posts.image.id);
  });

  it("extracts one post from its row and shows it queued", async () => {
    const { db, seed, state } = researchPostsSetup(Date.parse(NOW));
    const requests = recordRequests();
    const { user } = renderApp(postsPath, db, [pagesListHandler(Object.values(seed.pages))]);
    await screen.findByRole("table", { name: "Posts" });

    const row = within(rowOf(seed.posts.listedOnly.id));
    expect(row.getByText("Listed only")).toBeVisible();
    // Rows that are under way, done or not videos offer no Extract.
    expect(
      within(rowOf(seed.posts.queued.id)).queryByRole("button", { name: /^Extract/ }),
    ).not.toBeInTheDocument();
    expect(
      within(rowOf(seed.posts.image.id)).queryByRole("button", { name: /^Extract/ }),
    ).not.toBeInTheDocument();

    await user.click(row.getByRole("button", { name: "Extract How a hole becomes a tunnel" }));
    expect(await screen.findByText("1 queued")).toBeVisible();
    await waitFor(() => expect(row.getByText("Queued")).toBeVisible());
    expect(
      requests.find((request) => request.path === routes["research.posts.extract"].path),
    ).toMatchObject({ body: { videoIds: [seed.posts.listedOnly.id], depth: "full" } });
    expect(state.posts.find((post) => post.id === seed.posts.listedOnly.id)?.extractStatus).toBe(
      "queued",
    );
  });

  it("extracts up to 20 selected posts at once", async () => {
    const { db, seed, state } = researchPostsSetup(Date.parse(NOW));
    state.posts.push(...morePosts(seed, 25));
    const requests = recordRequests();
    const { user } = renderApp(`${postsPath}?size=50`, db, [
      pagesListHandler(Object.values(seed.pages)),
    ]);
    await screen.findByRole("table", { name: "Posts" });
    const bar = screen.getByRole("toolbar", { name: "Selected posts" });
    expect(within(bar).getByRole("button", { name: "Extract" })).toBeDisabled();

    await user.click(
      screen.getByRole("checkbox", { name: "Select every post that can be extracted" }),
    );
    expect(within(bar).getByText(/20 selected/)).toHaveTextContent(
      "20 selected · at most 20 at a time",
    );
    const boxes = screen
      .getAllByRole("checkbox")
      .filter((box) => box.getAttribute("aria-label")?.startsWith("Select ") ?? false)
      .slice(1);
    const checked = boxes.filter((box) => box.getAttribute("data-state") === "checked");
    expect(checked).toHaveLength(EXTRACT_MAX);
    // With 20 picked, the others wait: nothing more can be ticked.
    const unchecked = boxes.filter((box) => box.getAttribute("data-state") !== "checked");
    expect(unchecked.every((box) => box.hasAttribute("disabled"))).toBe(true);

    await user.click(screen.getByRole("combobox", { name: "Depth" }));
    await user.click(await screen.findByRole("option", { name: "Quick (measures only)" }));
    await user.click(within(bar).getByRole("button", { name: "Extract 20" }));

    const sent = await waitFor(() => {
      const request = requests.find(
        (candidate) => candidate.path === routes["research.posts.extract"].path,
      );
      if (!request) throw new Error("not sent");
      return request.body as { videoIds: string[]; depth: string };
    });
    expect(sent.videoIds).toHaveLength(EXTRACT_MAX);
    expect(sent.depth).toBe("quick");
    // The two done posts were picked too: the server leaves them alone.
    expect(await screen.findByText("18 queued · 2 already have a breakdown")).toBeVisible();
    await waitFor(() =>
      expect(within(bar).getByRole("button", { name: "Extract" })).toBeDisabled(),
    );
  });

  it("reports extractions another tab already asked for", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const reused = mockResearchTask({
      id: "f4253647-5869-4a7b-9ccd-00000000ffff",
      workspaceId: seed.pages.tiktok.workspaceId,
      pageId: seed.pages.tiktok.id,
      postId: seed.posts.listedOnly.id,
      status: "running",
    });
    const { user } = renderApp(postsPath, db, [
      pagesListHandler(Object.values(seed.pages)),
      http.post(`*${routes["research.posts.extract"].path}`, () =>
        HttpResponse.json({
          results: [{ videoId: seed.posts.listedOnly.id, outcome: "reused", task: reused }],
        }),
      ),
    ]);
    await screen.findByRole("table", { name: "Posts" });
    await user.click(
      within(rowOf(seed.posts.listedOnly.id)).getByRole("button", {
        name: "Extract How a hole becomes a tunnel",
      }),
    );
    expect(await screen.findByText("1 already runs")).toBeVisible();
    await waitFor(() =>
      expect(within(rowOf(seed.posts.listedOnly.id)).getByText("Queued")).toBeVisible(),
    );
  });

  it("extracts nothing in an archived workspace", async () => {
    const { db, seed, workspace } = researchPostsSetup(Date.parse(NOW));
    workspace.status = "archived";
    renderApp(postsPath, db, [pagesListHandler(Object.values(seed.pages))]);
    await screen.findByRole("table", { name: "Posts" });
    expect(screen.queryByRole("toolbar", { name: "Selected posts" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Extract/ })).not.toBeInTheDocument();
  });
});
