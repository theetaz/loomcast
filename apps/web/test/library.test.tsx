import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LIBRARY_VIEW_KEY } from "@/features/library/view-preference";
import { preloadPalette } from "@/features/palette/load";
import { mockContentItem, updateContentItem } from "@/mocks/content";
import { MOCK_USER, publish } from "@/mocks/db";
import { recordRequests } from "./support/kb";
import { at, librarySetup } from "./support/library";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";

const LIBRARY = "/w/rust-in-60-seconds/library";

function renderLibrary(db: ReturnType<typeof librarySetup>["db"], path = LIBRARY) {
  const stream = fakeStream(db);
  const view = renderApp(path, db, [], { createEventSource: stream.factory });
  return { ...view, stream };
}

async function table() {
  const caption = await screen.findByText(/^Videos, sorted by/);
  return caption.closest("table") as HTMLTableElement;
}

const rowTitles = (element: HTMLElement) =>
  within(element)
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0]?.textContent);

function rowOf(title: string) {
  return screen.getByRole("link", { name: title }).closest("tr") as HTMLTableRowElement;
}

describe("library table", () => {
  it("lists the workspace's items but the archived, newest change first", async () => {
    const { db, items } = librarySetup();
    renderLibrary(db);
    const grid = await table();
    await waitFor(() =>
      expect(rowTitles(grid)).toEqual([
        items.borrow.title,
        items.question.title,
        items.lifetimes.title,
        items.moves.title,
      ]),
    );
    // The other workspace's items never show here.
    expect(screen.queryByRole("link", { name: items.handoffs.title })).not.toBeInTheDocument();
    const row = within(rowOf(items.moves.title));
    expect(row.getByText("In review")).toHaveAttribute("data-tone", "amber");
    expect(row.getByText("v3")).toBeInTheDocument();
    expect(row.getByText("1:05")).toBeInTheDocument();
    expect(await row.findByText("Ownership basics")).toBeInTheDocument();
    expect(screen.getByText("4 videos")).toBeInTheDocument();
  });

  it("reads filters from the address and sends them to content.page", async () => {
    const { db, items, series, rust } = librarySetup();
    const requests = recordRequests();
    renderLibrary(
      db,
      `${LIBRARY}?states=review,script&series=${series.ownership.id}&from=2026-10-10&to=2026-10-31&q=moves`,
    );
    const grid = await table();
    await waitFor(() => expect(rowTitles(grid)).toEqual([items.moves.title]));

    const list = requests.find((request) => request.path === "/api/content/pages");
    expect(list?.query.get("page")).toBe("1");
    expect(list?.query.get("pageSize")).toBe("15");
    expect(list?.query.get("sort")).toBe("-updated");
    expect(list?.query.get("states")).toBe("script,review");
    expect(list?.query.get("seriesId")).toBe(series.ownership.id);
    expect(list?.query.get("q")).toBe("moves");
    expect(list?.query.get("targetFrom")).toBe(new Date(2026, 9, 10).toISOString());
    expect(list?.query.get("workspaceId")).toBe(rust.id);
    expect(screen.getByRole("searchbox", { name: "Search titles and pitches" })).toHaveValue(
      "moves",
    );
    expect(screen.getByRole("button", { name: "State: 2 states" })).toBeInTheDocument();
    expect(screen.getByLabelText("Target from")).toHaveValue("2026-10-10");
  });

  it("writes filter and sort changes into the address", async () => {
    const { db, items } = librarySetup();
    const { user, router } = renderLibrary(db);
    await table();

    await user.click(screen.getByRole("button", { name: "State: Any state" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Idea" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "In review" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ states: "idea,review" }));
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(rowTitles(screen.getByRole("table"))).toEqual([items.borrow.title, items.moves.title]),
    );

    await user.type(screen.getByRole("searchbox", { name: "Search titles and pitches" }), "loop");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ states: "idea,review", q: "loop" }),
    );
    await waitFor(() => expect(rowTitles(screen.getByRole("table"))).toEqual([items.borrow.title]));

    await user.click(screen.getByRole("button", { name: "Title" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        states: "idea,review",
        q: "loop",
        sort: "title",
      }),
    );
    expect(screen.getByRole("columnheader", { name: /Title/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ sort: "title" }));
  });

  it("drops invalid params and shows the filtered empty state", async () => {
    const { db } = librarySetup();
    const { user, router } = renderLibrary(db, `${LIBRARY}?states=drafting&sort=loudness&q=zebra`);
    expect(await screen.findByText("No videos match these filters")).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ q: "zebra" });
    // The filter bar and the empty state both offer it.
    const clear = screen.getAllByRole("button", { name: "Clear filters" });
    expect(clear).toHaveLength(2);
    await user.click(clear[1] as HTMLElement);
    await table();
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it("moves between rows with the arrow keys and opens one with Enter", async () => {
    const { db, items } = librarySetup();
    const { user, router } = renderLibrary(db);
    await table();
    const first = await screen.findByRole("link", { name: items.borrow.title });
    expect(first).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("link", { name: items.question.title })).toHaveAttribute(
      "tabindex",
      "-1",
    );

    act(() => first.focus());
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("link", { name: items.lifetimes.title })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("link", { name: items.question.title })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("link", { name: items.moves.title })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(first).toHaveFocus();
    expect(screen.getByRole("link", { name: items.borrow.title })).toHaveAttribute("tabindex", "0");

    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/w/rust-in-60-seconds/content/${items.question.id}`,
      ),
    );
    expect(
      await screen.findByRole("heading", { name: items.question.title, level: 1 }),
    ).toBeInTheDocument();
  });

  it("opens the old Content tab address as the workspace's library", async () => {
    const { db, items, rust } = librarySetup();
    const requests = recordRequests();
    const { router } = renderLibrary(db, `/workspaces/${rust.slug}/content`);
    const grid = await table();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/w/${rust.slug}/library`));
    await waitFor(() =>
      expect(rowTitles(grid)).toEqual([
        items.borrow.title,
        items.question.title,
        items.lifetimes.title,
        items.moves.title,
      ]),
    );
    expect(
      requests.find((request) => request.path === "/api/content/pages")?.query.get("workspaceId"),
    ).toBe(rust.id);
  });
});

/** The library setup plus `count` ideas in the first workspace, "Idea 1" the newest. */
function manyItems(count: number) {
  const setup = librarySetup();
  for (let index = 1; index <= count; index += 1) {
    const { item, versions } = mockContentItem({
      workspaceId: setup.rust.id,
      title: `Idea ${index}`,
      createdBy: MOCK_USER.id,
      createdAt: at(0),
      updatedAt: at(1_000 - index),
    });
    setup.db.contentItems.push(item);
    setup.db.contentVersions.push(...versions);
  }
  return setup;
}

describe("pages", () => {
  it("reads numbered pages from the address and walks them with history", async () => {
    // 60 ideas plus the setup's 4 live Rust items.
    const { db } = manyItems(60);
    const { user, router, history } = renderLibrary(db, `${LIBRARY}?page=2`);
    const grid = await table();
    // 15 a page by default.
    await waitFor(() => expect(rowTitles(grid)[0]).toBe("Idea 16"));
    expect(rowTitles(grid)).toHaveLength(15);
    const nav = screen.getByRole("navigation", { name: "Pagination, videos" });
    expect(nav).toHaveTextContent("16–30 of 64 videos");
    expect(screen.getByText("64 videos")).toBeInTheDocument();

    // A page link is a real link that keeps the other params; clicking it pushes history.
    await user.click(within(nav).getByRole("link", { name: "Previous page" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await waitFor(() => expect(rowTitles(grid)[0]).toBe("Idea 1"));
    act(() => history.back());
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 2 }));
    await waitFor(() => expect(rowTitles(grid)[0]).toBe("Idea 16"));
  });

  it("starts again on page 1 when a filter or the sort changes, keeping the size", async () => {
    const { db } = manyItems(60);
    const { user, router } = renderLibrary(db, `${LIBRARY}?page=2&size=25`);
    await table();
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 2, size: 25 }));
    await user.click(screen.getByRole("button", { name: "Title" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ sort: "title", size: 25 }));
    await user.type(screen.getByRole("searchbox", { name: "Search titles and pitches" }), "Idea");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ sort: "title", size: 25, q: "Idea" }),
    );
  });

  it("answers a page past the end with the last page and corrects the address", async () => {
    const { db } = manyItems(60);
    const { router } = renderLibrary(db, `${LIBRARY}?page=9&size=25`);
    const grid = await table();
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 3, size: 25 }));
    expect(rowTitles(grid)[0]).toBe("Idea 51");
  });

  it("drops bad paging params and hides the footer when everything fits", async () => {
    const { db } = librarySetup();
    const { router } = renderLibrary(db, `${LIBRARY}?page=abc&size=37`);
    await table();
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(screen.queryByRole("navigation", { name: "Pagination, videos" })).toBeNull();
  });
});

describe("live updates", () => {
  it("patches rows from content.item events", async () => {
    const { db, items, rust } = librarySetup();
    const { user } = renderLibrary(db, `${LIBRARY}?states=idea,script`);
    const grid = await table();
    await waitFor(() =>
      expect(rowTitles(grid)).toEqual([items.borrow.title, items.question.title]),
    );

    // A new idea from another writer does not push rows around: the reader is offered it.
    const created = mockContentItem({ workspaceId: rust.id, title: "Iterators are lazy" });
    db.contentItems.push(created.item);
    act(() => publish(db, { type: "content.item.created", payload: { item: created.item } }));
    const pill = await screen.findByRole("button", { name: "1 new · Refresh" });
    expect(rowTitles(grid)).toEqual([items.borrow.title, items.question.title]);
    await user.click(pill);
    await waitFor(() => expect(rowTitles(grid)[0]).toBe("Iterators are lazy"));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Refresh$/ })).not.toBeInTheDocument(),
    );

    // An idea gets its script: it changes in place.
    act(() => {
      updateContentItem(db, items.borrow.id, (item) => {
        item.state = "script";
        item.versionNo = 2;
      });
    });
    await waitFor(() =>
      expect(within(rowOf(items.borrow.title)).getByText("Script")).toBeVisible(),
    );
    expect(within(rowOf(items.borrow.title)).getByText("v2")).toBeInTheDocument();

    // The script moves on to storyboard: its row stays, showing the new state, until a refresh.
    act(() => {
      updateContentItem(db, items.question.id, (item) => {
        item.state = "storyboard";
      });
    });
    await waitFor(() =>
      expect(within(rowOf(items.question.title)).getByText("Storyboard")).toBeVisible(),
    );
    await user.click(await screen.findByRole("button", { name: "List changed · Refresh" }));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: items.question.title })).not.toBeInTheDocument(),
    );
    // Rows are newest change first again: the edited idea is now the newest.
    expect(rowTitles(grid)).toEqual([items.borrow.title, "Iterators are lazy"]);
  });
});

describe("grid", () => {
  it("draws the page as cards, pages like the table and remembers the view", async () => {
    const { db, items } = manyItems(20);
    const requests = recordRequests();
    const { user, router, unmount } = renderLibrary(db);
    await table();

    await user.click(screen.getByRole("radio", { name: "Grid" }));
    const grid = await screen.findByRole("list", { name: "Videos, sorted by updated, descending" });
    // 20 ideas and the setup's 4 live Rust items: 15 cards on the first page.
    await waitFor(() => expect(within(grid).getAllByRole("listitem")).toHaveLength(15));
    expect(within(grid).getByRole("link", { name: "Idea 1" })).toHaveAttribute(
      "href",
      expect.stringContaining("/content/"),
    );
    expect(window.localStorage.getItem(LIBRARY_VIEW_KEY)).toBe("grid");
    // The grid reads the same server pages as the table. Other lists (series, workspaces) can
    // still be loading, so only the content requests are compared.
    const contentReads = requests.filter(
      (request) =>
        request.path.startsWith("/api/content/") && request.path !== "/api/content/counts",
    );
    expect(contentReads.at(-1)?.path).toBe("/api/content/pages");

    const nav = screen.getByRole("navigation", { name: "Pagination, videos" });
    await user.click(within(nav).getByRole("link", { name: "Next page" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ page: 2 }));
    await waitFor(() => expect(within(grid).getAllByRole("listitem")).toHaveLength(9));
    expect(within(grid).getByRole("link", { name: items.borrow.title })).toBeInTheDocument();

    unmount();
    renderLibrary(db);
    expect(
      await screen.findByRole("list", { name: "Videos, sorted by updated, descending" }),
    ).toBeInTheDocument();
  });

  it("sorts with the sort menu, starting again on page 1", async () => {
    window.localStorage.setItem(LIBRARY_VIEW_KEY, "grid");
    const { db } = manyItems(20);
    const { user, router } = renderLibrary(db, `${LIBRARY}?page=2&size=10`);
    await screen.findByRole("list", { name: /^Videos, sorted by/ });
    // The table sorts by its headers, so only the other views show the menu.
    await user.click(screen.getByRole("button", { name: "Sort: Updated, descending" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Title" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ sort: "title", size: 10 }));
    await user.click(screen.getByRole("button", { name: "Sort: Title, ascending" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Descending" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ sort: "-title", size: 10 }));
    expect(
      await screen.findByRole("list", { name: "Videos, sorted by title, descending" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Table" }));
    await table();
    expect(screen.queryByRole("button", { name: /^Sort:/ })).not.toBeInTheDocument();
  });

  it("falls back to the table for an unknown stored view", async () => {
    window.localStorage.setItem(LIBRARY_VIEW_KEY, "mosaic");
    const { db } = librarySetup();
    renderLibrary(db);
    expect(await table()).toBeInTheDocument();
  });
});

describe("pipeline board", () => {
  it("groups items into state columns and remembers the view", async () => {
    const { db, items } = librarySetup();
    const { user, unmount } = renderLibrary(db);
    await table();

    await user.click(screen.getByRole("radio", { name: "Board" }));
    const board = await screen.findByRole("region", { name: "Pipeline board" });
    const columns = within(board)
      .getAllByRole("listitem")
      .filter((item) => item.dataset.state);
    expect(columns.map((column) => column.dataset.state)).toEqual([
      "idea",
      "script",
      "storyboard",
      "voice",
      "render",
      "review",
      "approved",
      "scheduled",
      "published",
    ]);
    const idea = within(board).getByRole("listitem", { name: "Idea, 1 item" });
    expect(
      within(idea)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([items.borrow.title]);
    expect(within(board).getByRole("listitem", { name: "Voice, 0 items" })).toHaveTextContent(
      "Nothing here",
    );
    expect(window.localStorage.getItem(LIBRARY_VIEW_KEY)).toBe("board");

    unmount();
    renderLibrary(db, `${LIBRARY}?states=review,archived`);
    const again = await screen.findByRole("region", { name: "Pipeline board" });
    await waitFor(() =>
      expect(
        within(again)
          .getAllByRole("listitem")
          .filter((item) => item.dataset.state)
          .map((column) => column.dataset.state),
      ).toEqual(["review", "archived"]),
    );
    expect(within(again).getByRole("link", { name: items.archived.title })).toBeInTheDocument();
  });
});

describe("quick actions", () => {
  it("produces an idea through review and offers only allowed actions", async () => {
    const { db, items } = librarySetup();
    const requests = recordRequests();
    const { user } = renderLibrary(db);
    await table();

    await user.click(
      await screen.findByRole("button", { name: `Actions for ${items.moves.title}` }),
    );
    expect(await screen.findByRole("menuitem", { name: "Produce through review" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: `Actions for ${items.borrow.title}` }));
    await user.click(await screen.findByRole("menuitem", { name: "Produce through review" }));
    expect(await screen.findByText("Production started")).toBeInTheDocument();
    const action = requests.find((request) => request.path.endsWith("/actions"));
    expect(action?.path).toBe(`/api/content/${items.borrow.id}/actions`);
    expect(action?.body).toEqual({ action: "produce", through: "review" });
  });

  it("archives after a confirmation and drops the row", async () => {
    const { db, items } = librarySetup();
    const { user } = renderLibrary(db);
    await table();

    await user.click(
      await screen.findByRole("button", { name: `Actions for ${items.question.title}` }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(`Archive ${items.question.title}?`);
    await user.click(within(dialog).getByRole("button", { name: "Archive" }));

    await waitFor(() =>
      expect(screen.queryByRole("link", { name: items.question.title })).not.toBeInTheDocument(),
    );
    expect(db.contentItems.find((item) => item.id === items.question.id)?.state).toBe("archived");
  });
});

describe("new idea", () => {
  it("adds an idea to the open workspace and the chosen series", async () => {
    const { db, rust, series } = librarySetup();
    const requests = recordRequests();
    const { user } = renderLibrary(db);
    await table();

    await user.click(screen.getByRole("button", { name: "New idea" }));
    const dialog = await screen.findByRole("dialog", { name: "New idea" });
    await user.click(within(dialog).getByRole("button", { name: "Add idea" }));
    expect(await within(dialog).findByText("Give the idea a title.")).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText("Title"), "Traits as contracts");
    await user.type(within(dialog).getByLabelText(/Pitch/), "One trait, three impls.");
    // Inside a workspace the idea always goes into it: there is nothing to pick.
    expect(within(dialog).queryByRole("combobox", { name: /Workspace/ })).not.toBeInTheDocument();

    // The series select stays disabled until the workspace's series have loaded.
    const seriesSelect = within(dialog).getByRole("combobox", { name: /Series/ });
    await waitFor(() => expect(seriesSelect).toBeEnabled());
    await user.click(seriesSelect);
    await user.click(await screen.findByRole("option", { name: series.errors.name }));
    await user.click(within(dialog).getByRole("button", { name: "Add idea" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("link", { name: "Traits as contracts" })).toBeInTheDocument();
    const create = requests.find((request) => request.method === "POST");
    expect(create?.path).toBe(`/api/workspaces/${rust.id}/content`);
    expect(create?.body).toEqual({
      title: "Traits as contracts",
      pitch: "One trait, three impls.",
      seriesId: series.errors.id,
    });
  });
});

describe("palette", () => {
  it("finds the workspace's videos by title and opens them", async () => {
    await preloadPalette();
    const { db, items, rust } = librarySetup();
    const requests = recordRequests();
    const { user, router } = renderLibrary(db);
    await table();

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }),
      );
    });
    const palette = await screen.findByRole("dialog", { name: "Search or jump to" });
    await user.keyboard("borrow");
    const option = await within(palette).findByRole("option", { name: /Why the borrow checker/ });
    expect(option).toHaveTextContent("Idea");
    const searches = requests.filter(
      (request) => request.path === "/api/content" && request.query.get("q"),
    );
    expect(searches).toHaveLength(1);
    expect(searches[0]?.query.get("workspaceId")).toBe(rust.id);

    await user.click(option);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/w/${rust.slug}/content/${items.borrow.id}`),
    );
  });
});

describe("library types", () => {
  /** Makes two of the Rust items a carousel and a text post. */
  function typedSetup() {
    const setup = librarySetup();
    updateContentItem(setup.db, setup.items.question.id, (item) => {
      item.format = "carousel";
    });
    updateContentItem(setup.db, setup.items.borrow.id, (item) => {
      item.format = "text";
    });
    return setup;
  }

  it("filters by type from the chips, writing types and sending formats", async () => {
    const { db, items } = typedSetup();
    const requests = recordRequests();
    const { user, router } = renderLibrary(db);
    await table();
    const chips = screen.getByRole("toolbar", { name: "Type" });
    expect(within(chips).getByRole("button", { name: /^All/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(within(chips).getByRole("button", { name: /^Carousels/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({ types: "carousel" }));
    await waitFor(() =>
      expect(rowTitles(screen.getByRole("table"))).toEqual([items.question.title]),
    );
    const page = requests.findLast((request) => request.path === "/api/content/pages");
    expect(page?.query.get("formats")).toBe("carousel");
    // The chips count every type, whatever types are chosen.
    const counts = requests.filter((request) => request.path === "/api/content/counts");
    expect(counts.length).toBeGreaterThan(0);
    expect(counts.every((request) => request.query.get("formats") === null)).toBe(true);
    expect(within(chips).getByRole("button", { name: /^All/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await user.click(within(chips).getByRole("button", { name: /^Text/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({ types: "carousel,text" }));

    await user.click(within(chips).getByRole("button", { name: /^All/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await waitFor(() => expect(rowTitles(screen.getByRole("table"))).toHaveLength(4));
  });

  it("drops an unknown type from the address and keeps the known ones in order", async () => {
    const { db, items } = typedSetup();
    const { router } = renderLibrary(db, `${LIBRARY}?types=text,bogus,carousel`);
    const grid = await table();
    await waitFor(() =>
      expect(rowTitles(grid)).toEqual([items.borrow.title, items.question.title]),
    );
    expect(router.state.location.search).toEqual({ types: "carousel,text" });
    const chips = screen.getByRole("toolbar", { name: "Type" });
    expect(
      within(chips)
        .getAllByRole("button", { pressed: true })
        .map((chip) => chip.getAttribute("data-type-chip")),
    ).toEqual(["carousel", "text"]);
  });

  it("names each item's type in a Type column", async () => {
    const { db, items } = typedSetup();
    renderLibrary(db);
    await table();
    expect(screen.getByRole("columnheader", { name: "Type" })).toBeInTheDocument();
    await waitFor(() =>
      expect(within(rowOf(items.question.title)).getByText("Carousel")).toBeInTheDocument(),
    );
  });

  it("clears the types with the other filters", async () => {
    const { db } = typedSetup();
    const { user, router } = renderLibrary(db, `${LIBRARY}?types=story`);
    expect(await screen.findByText("No videos match these filters")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Clear filters" })[0] as HTMLElement);
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });
});

describe("library grid shapes", () => {
  it("draws every type in a card of the same size, text posts as their words", async () => {
    window.localStorage.setItem(LIBRARY_VIEW_KEY, "grid");
    const { db, items } = librarySetup();
    const shapes = [
      [items.borrow.id, "text"],
      [items.question.id, "video"],
      [items.lifetimes.id, "story"],
    ] as const;
    for (const [id, format] of shapes) {
      updateContentItem(db, id, (item) => {
        item.format = format;
      });
    }
    renderLibrary(db);
    const grid = await screen.findByRole("list", { name: /^Videos, sorted by/ });
    await waitFor(() => expect(within(grid).getAllByRole("listitem")).toHaveLength(4));
    expect(grid.className).toContain("grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]");

    const media = (id: string) =>
      grid.querySelector(`[data-item-id="${id}"] [data-card-media]`) as HTMLElement;
    for (const card of within(grid).getAllByRole("listitem")) {
      expect(card.querySelector("[data-card-media]")).toHaveClass("aspect-[4/5]");
    }
    // A text post draws its words instead of a picture.
    const text = media(items.borrow.id);
    expect(text.querySelector("[data-text-tile]")).toHaveTextContent("Show the error first.");
    expect(text.querySelector("[data-slot=poster]")).toBeNull();
    // A horizontal video sits whole in the box; vertical and square pictures cover it.
    expect(media(items.question.id)).toHaveAttribute("data-fit", "contain");
    expect(media(items.moves.id)).toHaveAttribute("data-fit", "cover");
    expect(media(items.lifetimes.id).querySelector("[data-story-ring]")).not.toBeNull();
    // The type is named on every card.
    expect(within(media(items.question.id)).getByText("Video")).toBeInTheDocument();
    expect(within(media(items.moves.id)).getByText("Reel")).toBeInTheDocument();
  });
});
