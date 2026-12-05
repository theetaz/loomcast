import type { KbSearchHit } from "@loomcast/contracts";
import { KB_SNIPPET_MATCH_END, KB_SNIPPET_MATCH_START, routes } from "@loomcast/contracts";
import { act, screen, waitFor, within } from "@testing-library/react";
import { delay, HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type PaletteModule, preloadPalette, resetPaletteLoader } from "@/features/palette/load";
import { matchScore, rankByMatch } from "@/features/palette/match";
import { readRecent, recordRecent } from "@/features/palette/recent";
import { KB_SEARCH_DEBOUNCE_MS } from "@/features/palette/use-kb-search";
import { createMockDb, MOCK_USER, mockId, mockWorkspace } from "@/mocks/db";
import { currentPath, renderApp } from "./support/render";

function setup(role: "owner" | "admin" = "owner") {
  const rust = mockWorkspace({
    name: "Rust in 60 seconds",
    slug: "rust-in-60-seconds",
    updatedAt: "2026-10-12T09:00:00.000Z",
  });
  const postgres = mockWorkspace({
    name: "Postgres tricks",
    slug: "postgres-tricks",
    updatedAt: "2026-10-11T09:00:00.000Z",
  });
  const db = createMockDb({
    signedIn: true,
    user: { ...MOCK_USER, role },
    workspaces: [rust, postgres],
  });
  return { db, rust, postgres };
}

function hit(
  workspaceId: string,
  title: string,
  overrides: Partial<KbSearchHit> = {},
): KbSearchHit {
  return {
    entryId: mockId(),
    workspaceId,
    kind: "brainstorm",
    title,
    snippet: `about ${KB_SNIPPET_MATCH_START}${title}${KB_SNIPPET_MATCH_END} and more`,
    score: 1,
    ...overrides,
  };
}

const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
  });

const palette = () => screen.getByRole("dialog", { name: "Search or jump to" });
const options = () => within(palette()).queryAllByRole("option");
const selectedOption = () =>
  options().find((option) => option.getAttribute("aria-selected") === "true");

/** Records every search to `pathname` the app sends, with its workspace and abort signal. */
function spyOnSearches(pathname = "/api/kb/search") {
  const realFetch = globalThis.fetch;
  const searches: {
    q: string;
    workspaceId: string | null;
    signal: AbortSignal | null | undefined;
  }[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === pathname && url.searchParams.get("q")) {
      searches.push({
        q: url.searchParams.get("q") ?? "",
        workspaceId: url.searchParams.get("workspaceId"),
        signal: init?.signal,
      });
    }
    return realFetch(input, init);
  });
  return { searches, spy };
}

afterEach(() => {
  resetPaletteLoader();
  vi.restoreAllMocks();
  document.documentElement.classList.remove("dark");
});

describe("matching", () => {
  it("prefers exact and prefix matches and needs every word otherwise", () => {
    expect(matchScore("", "Anything")).toBeGreaterThan(0);
    expect(matchScore("rust", "Rust")).toBeGreaterThan(matchScore("rust", "Rust in 60 seconds"));
    expect(matchScore("rust", "Rust in 60 seconds")).toBeGreaterThan(
      matchScore("rust", "Learn Rust"),
    );
    expect(matchScore("tok", "Access tokens")).toBeGreaterThan(0);
    expect(matchScore("mcp key", "Access tokens", ["mcp", "key"])).toBeGreaterThan(0);
    expect(matchScore("mcp nope", "Access tokens", ["mcp"])).toBe(0);
    expect(matchScore("cafe", "Café notes")).toBeGreaterThan(0);
    expect(rankByMatch(["Learn Rust", "Rust", "Go"], "rust", (label) => ({ label }))).toEqual([
      "Rust",
      "Learn Rust",
    ]);
  });

  it("keeps recent picks per user, newest first, without duplicates or foreign links", () => {
    const entry = (id: string) => ({
      id,
      source: "workspaces",
      label: id,
      href: `/workspaces/${id}`,
    });
    recordRecent("u1", entry("a"));
    recordRecent("u1", entry("b"));
    recordRecent("u1", entry("a"));
    recordRecent("u1", { ...entry("evil"), href: "//example.test/phish" });
    recordRecent("u1", { ...entry("evil2"), href: "https://example.test" });
    expect(readRecent("u1").map((item) => item.id)).toEqual(["a", "b"]);
    expect(readRecent("u2")).toEqual([]);
    for (const id of ["c", "d", "e", "f", "g"]) recordRecent("u1", entry(id));
    expect(readRecent("u1").map((item) => item.id)).toEqual(["g", "f", "e", "d", "c"]);

    window.localStorage.setItem(`loomcast-palette-recent:u3`, "{not json");
    expect(readRecent("u3")).toEqual([]);
  });
});

describe("command palette", () => {
  // The palette chunk is normally preloaded on idle; these tests start with it loaded.
  beforeEach(async () => {
    await preloadPalette();
  });

  it("opens with ⌘K, Ctrl+K and the topbar button, without any animation", async () => {
    const { db } = setup();
    const { user } = renderApp("/", db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    expect(palette()).toBeInTheDocument();
    const content = document.querySelector<HTMLElement>("[data-slot=command-dialog-content]");
    const overlay = document.querySelector<HTMLElement>("[data-slot=command-dialog-overlay]");
    for (const element of [content, overlay]) {
      expect(element?.className).not.toMatch(/animate-|transition|duration-/);
      expect(element?.getAttribute("style") ?? "").not.toMatch(/animation|transition/);
    }
    expect(within(palette()).getByRole("combobox")).toHaveFocus();

    // The shortcut toggles; Escape closes.
    press("k", { metaKey: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    press("k", { ctrlKey: true });
    expect(palette()).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /search or jump to/i }));
    expect(palette()).toBeInTheDocument();
  });

  it("filters as you type and opens the highlighted item with Enter", async () => {
    const { db } = setup();
    const { user, router } = renderApp("/", db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    // Before typing: workspaces, actions and pages.
    expect(
      await within(palette()).findByRole("option", { name: /Postgres tricks/ }),
    ).toBeInTheDocument();
    expect(within(palette()).getByRole("option", { name: "New workspace" })).toBeInTheDocument();
    expect(within(palette()).getByRole("option", { name: /Members/ })).toBeInTheDocument();

    await user.keyboard("postgr");
    await waitFor(() =>
      expect(options().map((option) => option.textContent)).toEqual([
        "Postgres trickspostgres-tricks",
      ]),
    );
    expect(selectedOption()?.textContent).toContain("Postgres tricks");
    await user.keyboard("{Enter}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(currentPath(router)).toBe("/w/postgres-tricks"));
  });

  it("moves with the arrow keys, wraps, and remembers picks in Recent", async () => {
    const { db } = setup();
    const { user, router } = renderApp("/", db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    await user.keyboard("tokens");
    await waitFor(() => expect(selectedOption()?.textContent).toContain("Access tokens"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(currentPath(router)).toBe("/settings/tokens"));

    press("k", { metaKey: true });
    const recent = within(palette()).getByRole("group", { name: "Recent" });
    expect(
      within(recent)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Access tokensAccount settings"]);
    // The first row is selected; ArrowUp wraps to the last one, ArrowDown back.
    expect(selectedOption()?.textContent).toBe("Access tokensAccount settings");
    await user.keyboard("{ArrowUp}");
    expect(selectedOption()).toBe(options().at(-1));
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(selectedOption()).toBe(options()[1]);

    // Recent only shows while the search is empty.
    await user.keyboard("rust");
    expect(within(palette()).queryByRole("group", { name: "Recent" })).toBeNull();
  });

  it("hides sections a member can't open", async () => {
    const { db } = setup("admin");
    const { user } = renderApp("/", db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    await user.keyboard("members");
    // The guide's Settings page still matches; the Members section does not.
    expect(await within(palette()).findByRole("option", { name: /^Settings/ })).toBeInTheDocument();
    expect(within(palette()).queryByRole("option", { name: /^Members/ })).not.toBeInTheDocument();
  });

  it("runs actions: new workspace and the theme", async () => {
    const { db } = setup();
    const { user } = renderApp("/", db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    await user.keyboard("dark");
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.documentElement).toHaveClass("dark");

    press("k", { metaKey: true });
    expect(
      within(palette()).getByRole("option", { name: "Switch to light theme" }),
    ).toBeInTheDocument();
    await user.keyboard("new works");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog", { name: "New workspace" })).toBeInTheDocument();
  });

  it("searches the open workspace's videos and switches workspace", async () => {
    const { db, rust, postgres } = setup();
    const { searches } = spyOnSearches("/api/content");
    const { user, router } = renderApp(`/w/${rust.slug}/library`, db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    const switcher = await within(palette()).findByRole("group", { name: "Switch workspace" });
    expect(
      within(switcher)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Rust in 60 secondsCurrent", "Postgres trickspostgres-tricks"]);

    await user.keyboard("tricks");
    await waitFor(() => expect(searches.map((search) => search.q)).toEqual(["tricks"]));
    expect(searches[0]?.workspaceId).toBe(rust.id);

    await user.click(await within(palette()).findByRole("option", { name: /Postgres tricks/ }));
    await waitFor(() => expect(currentPath(router)).toBe(`/w/${postgres.slug}`));
  });

  it("lists the sidebar's pages with their descriptions, and finds them by their old names", async () => {
    const { db, rust } = setup();
    const { user, router } = renderApp(`/w/${rust.slug}`, db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    const goTo = await within(palette()).findByRole("group", { name: "Go to" });
    // The workspace's pages join the account's once the workspace has loaded; on a slow machine
    // the palette can open first, so wait for them before reading the order.
    await within(goTo).findByRole("option", { name: /^Overview/ });
    const labels = within(goTo)
      .getAllByRole("option")
      .map((option) => option.querySelector("span > span")?.textContent);
    expect(labels.slice(0, 17)).toEqual([
      "Overview",
      "Library",
      "Review",
      "Missed posts",
      "Calendar",
      "Analytics",
      "Projects",
      "Board",
      "Chat",
      "Skills",
      "Tools",
      "Knowledge",
      "Research",
      "Series",
      "Workspace settings",
      "Guide",
      "Account settings",
    ]);
    expect(within(goTo).getByRole("option", { name: /^Review/ })).toHaveTextContent(
      "Approve videos or send them back before they post.",
    );

    const goToNames = () =>
      within(within(palette()).getByRole("group", { name: "Go to" }))
        .getAllByRole("option")
        .map((option) => option.querySelector("span > span")?.textContent);
    const search = async (text: string) => {
      await user.clear(within(palette()).getByRole("combobox"));
      await user.keyboard(text);
    };
    await search("approvals");
    await waitFor(() => expect(goToNames().slice(0, 2)).toEqual(["Review", "Missed posts"]));
    await search("videos");
    await waitFor(() => expect(goToNames()[0]).toBe("Library"));
    await search("ideas chat");
    await waitFor(() => expect(goToNames()[0]).toBe("Chat"));
    await search("agent skills");
    await waitFor(() => expect(goToNames()[0]).toBe("Skills"));
    await search("cm");
    await waitFor(() => expect(goToNames()[0]).toBe("Tools"));
    await search("production");
    await waitFor(() => expect(goToNames().slice(0, 2)).toEqual(["Projects", "Board"]));
    await user.click(within(palette()).getByRole("option", { name: /^Board/ }));
    await waitFor(() => expect(currentPath(router)).toBe(`/w/${rust.slug}/production`));

    press("k", { metaKey: true });
    await user.keyboard("missed");
    await user.click(await within(palette()).findByRole("option", { name: /^Missed posts/ }));
    await waitFor(() => expect(currentPath(router)).toBe(`/w/${rust.slug}/review?tab=missed`));
  });

  it("lists the pages that are the same everywhere without a workspace", async () => {
    const { db } = setup();
    renderApp("/workspaces", db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    const goTo = await within(palette()).findByRole("group", { name: "Go to" });
    expect(within(goTo).getByRole("option", { name: /^Guide/ })).toBeInTheDocument();
    expect(within(goTo).getByRole("option", { name: /^Skills/ })).toHaveTextContent(
      "across every workspace",
    );
    expect(within(goTo).getByRole("option", { name: /^Tools/ })).toBeInTheDocument();
    expect(within(goTo).getByRole("option", { name: /^Account settings/ })).toBeInTheDocument();
    expect(within(goTo).queryByRole("option", { name: /^Library/ })).not.toBeInTheDocument();
  });

  it("offers a new brainstorm in the open workspace", async () => {
    const { db, rust } = setup();
    const { user, router } = renderApp(`/w/${rust.slug}`, db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    await user.keyboard("brainstorm");
    const option = await within(palette()).findByRole("option", {
      name: "New brainstorm in Rust in 60 seconds",
    });
    await user.click(option);
    await waitFor(() => expect(currentPath(router)).toBe(`/w/${rust.slug}/kb/new?kind=brainstorm`));
  });
});

describe("knowledge-base search", () => {
  beforeEach(async () => {
    await preloadPalette();
  });

  it("waits for two characters and a pause, then opens a hit", async () => {
    const { db, rust } = setup();
    const found = hit(rust.id, "Ownership in one picture");
    const { searches } = spyOnSearches();
    const { user, router } = renderApp("/", db, [
      http.get("*/api/kb/search", () => HttpResponse.json({ items: [found] })),
    ]);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    await user.keyboard("o");
    await new Promise((resolve) => setTimeout(resolve, KB_SEARCH_DEBOUNCE_MS + 50));
    expect(searches).toHaveLength(0);

    await user.keyboard("wn");
    const group = await within(palette()).findByRole("group", { name: "Knowledge base" });
    const option = await within(group).findByRole("option", { name: /Ownership in one picture/ });
    expect(searches.map((search) => search.q)).toEqual(["own"]);
    // `/` opens the most recent workspace, so the search stays in it.
    expect(searches[0]?.workspaceId).toBe(rust.id);
    // The match is highlighted with an element, never markup from the server.
    expect(
      within(option).getByText("Ownership in one picture", { selector: "mark" }),
    ).toBeInTheDocument();

    await user.click(option);
    await waitFor(() => expect(currentPath(router)).toBe(`/w/${rust.slug}/kb/${found.entryId}`));
  });

  it("holds the videos group's place with a row while its first answer is on its way", async () => {
    const { db } = setup();
    const { user } = renderApp("/", db, [
      http.get(`*${routes["content.list"].path}`, async () => {
        await delay("infinite");
      }),
    ]);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    await user.keyboard("own");
    expect(
      await within(palette()).findByRole("option", { name: "Searching videos…" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("aborts the request for an older query and never shows its answer", async () => {
    const { db, rust } = setup();
    const { searches } = spyOnSearches();
    let releaseSlow: () => void = () => {};
    const slow = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    const { user } = renderApp("/", db, [
      http.get("*/api/kb/search", async ({ request }) => {
        const q = new URL(request.url).searchParams.get("q");
        if (q === "own") {
          await slow;
          return HttpResponse.json({ items: [hit(rust.id, "Stale answer")] });
        }
        return HttpResponse.json({ items: [hit(rust.id, "Borrowing rules")] });
      }),
    ]);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    await user.keyboard("own");
    await waitFor(() => expect(searches).toHaveLength(1));
    expect(
      await within(palette()).findByRole("option", { name: "Searching the knowledge base…" }),
    ).toHaveAttribute("aria-disabled", "true");

    await user.keyboard("er");
    await waitFor(() => expect(searches).toHaveLength(2));
    expect(searches[0]?.signal?.aborted).toBe(true);
    expect(searches[1]?.q).toBe("owner");
    expect(
      await within(palette()).findByRole("option", { name: /Borrowing rules/ }),
    ).toBeInTheDocument();

    releaseSlow();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(palette()).queryByText("Stale answer")).toBeNull();
    expect(within(palette()).getByRole("option", { name: /Borrowing rules/ })).toBeInTheDocument();
  });

  it("explains a failed search without hiding the other results", async () => {
    const { db } = setup();
    const { user } = renderApp("/", db, [
      http.get("*/api/kb/search", () =>
        HttpResponse.json({ error: { code: "internal", message: "Boom" } }, { status: 500 }),
      ),
    ]);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    await user.keyboard("rust");
    expect(
      await within(palette()).findByRole("option", { name: /Couldn't search the knowledge base/ }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      within(palette()).getByRole("option", { name: /^Rust in 60 seconds/ }),
    ).toBeInTheDocument();
  });
});

describe("palette chunk", () => {
  it("opens at once with ⌘K when the chunk is preloaded", async () => {
    await preloadPalette();
    const { db } = setup();
    renderApp("/", db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    // Synchronously: no waiting on a chunk that is already there.
    expect(palette()).toBeInTheDocument();
    expect(within(palette()).getByRole("combobox")).toHaveFocus();
  });

  it("opens as soon as the chunk arrives when asked before it loaded", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const importer = vi.fn(async (): Promise<PaletteModule> => {
      await gate;
      return import("@/features/palette/CommandPalette");
    });
    resetPaletteLoader(importer);
    const { db } = setup();
    const { user } = renderApp("/", db);
    const button = await screen.findByRole("button", { name: /search or jump to/i });

    await user.hover(button);
    expect(importer).toHaveBeenCalledTimes(1);
    press("k", { ctrlKey: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // Nothing stands in for the palette while it loads.
    expect(screen.queryByRole("status", { name: /loading/i })).toBeNull();

    release();
    expect(await screen.findByRole("dialog", { name: "Search or jump to" })).toBeInTheDocument();
    expect(within(palette()).getByRole("combobox")).toHaveFocus();
    // The idle preload, the hover and the shortcut shared one import.
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it("explains a chunk that failed to load and tries again next time", async () => {
    const importer = vi.fn(
      (): Promise<PaletteModule> => Promise.reject(new Error("Failed to fetch module")),
    );
    resetPaletteLoader(importer);
    const { db } = setup();
    renderApp("/", db);
    await screen.findByRole("button", { name: /search or jump to/i });

    press("k", { metaKey: true });
    expect(await screen.findByText("Couldn't open search")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    importer.mockImplementation(() => import("@/features/palette/CommandPalette"));
    press("k", { metaKey: true });
    expect(await screen.findByRole("dialog", { name: "Search or jump to" })).toBeInTheDocument();
  });
});
