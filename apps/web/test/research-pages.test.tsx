import { RESEARCH_PAGE_STATUSES } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addLinesError, readAddLines, refusedLine } from "@/features/research/pages/add-lines";
import { pageState, sparkPoints } from "@/features/research/pages/PageBits";
import { ApiError } from "@/lib/api";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { researchBase, researchSetup } from "./support/research";

const NOW = "2026-12-04T12:00:00.000Z";
const PAGES = `${researchBase}/pages`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("add page lines", () => {
  it("reads links and handles line by line, with a problem per line", () => {
    const lines = readAddLines(
      [
        "https://www.tiktok.com/@mildly.elsewhere",
        "",
        "@animagraffs",
        "https://example.com/someone",
        "https://www.tiktok.com/@Mildly.Elsewhere/video/1",
      ].join("\n"),
      null,
    );
    expect(lines.map((line) => [line.line, line.profile?.handle ?? null, line.problem])).toEqual([
      [1, "mildly.elsewhere", null],
      [3, null, "Pick the platform for a handle."],
      [4, null, "Paste a profile link or an @handle."],
      [5, "mildly.elsewhere", "Same page as line 1."],
    ]);
    expect(addLinesError(lines)).toBe("3 lines can't be added. Fix the marked lines.");

    const picked = readAddLines("@animagraffs\nhttps://x.com/gearheads", "youtube");
    expect(picked.map((line) => line.request)).toEqual([
      { input: "@animagraffs", platform: "youtube" },
      { input: "https://x.com/gearheads" },
    ]);
    expect(picked.map((line) => line.profile?.platform)).toEqual(["youtube", "x"]);
    expect(addLinesError(picked)).toBeNull();
    expect(addLinesError([])).toBe("Paste at least one link or @handle.");
    expect(
      addLinesError(readAddLines(Array.from({ length: 21 }, (_, i) => `@p${i}`).join("\n"), "x")),
    ).toBe("Add at most 20 pages at once; this has 21.");
  });

  it("finds the line a refusal names", () => {
    const lines = readAddLines("@a\n@b", "tiktok");
    expect(
      refusedLine(new ApiError(409, "conflict", "dup", { reason: "duplicate", index: 1 }), lines)
        ?.line,
    ).toBe(2);
    expect(
      refusedLine(
        new ApiError(400, "validation_failed", "bad", [{ path: "pages.0.input", message: "bad" }]),
        lines,
      )?.line,
    ).toBe(1);
    expect(
      refusedLine(new ApiError(409, "conflict", "limit", { reason: "limit" }), lines),
    ).toBeNull();
  });
});

describe("page states", () => {
  it("names every state a page can be in", () => {
    const { seed } = researchSetup();
    const { pages } = seed;
    const label = (page: (typeof pages)[keyof typeof pages]) => pageState(page)?.label ?? null;
    expect(label(pages.tiktok)).toBe("Extracting 5 of 8");
    expect(label(pages.archived)).toBe("Archived");
    expect(label(pages.suggested)).toBe("Suggested");
    expect(label(pages.listFailed)).toBe("Listing failed");
    expect(pageState(pages.listFailed)?.detail).toBe("X answered 429 three times.");
    expect(label(pages.neverListed)).toBe("Not listed yet");
    expect(label(pages.paused)).toBe("Paused");
    expect(label(pages.instagramLimited)).toBe("Limited source");
    expect(label(pages.instagramOfficial)).toBeNull();
    expect(label({ ...pages.facebookManual, lastListedAt: null, listSource: null })).toBe(
      "Paste links",
    );
    expect(RESEARCH_PAGE_STATUSES).toContain("suggested");
  });

  it("draws the followers line only with two points or more", () => {
    expect(sparkPoints([5])).toBeNull();
    expect(sparkPoints([0, 10])).toBe("1.0,19.0 63.0,1.0");
  });
});

describe("pages table", () => {
  it("lists every page with its numbers, source and refresh", async () => {
    const { db, seed } = researchSetup();
    renderApp(PAGES, db);
    const table = await screen.findByRole("table", { name: "Research pages" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(Object.keys(seed.pages).length);

    const row = (id: string) => rows.find((entry) => entry.dataset.pageId === id) as HTMLElement;
    const cells = (id: string) =>
      within(row(id))
        .getAllByRole("cell")
        .slice(2)
        .map((cell) => cell.textContent);
    expect(cells(seed.pages.tiktok.id)).toEqual([
      "TikTok",
      "Added",
      "91",
      "412K",
      "2.5",
      "17K",
      "7",
      "4 days agoMac mini",
      "Weekly",
      "",
    ]);
    expect(cells(seed.pages.instagramOfficial.id)).toContain("4 days agoOfficial API");
    expect(cells(seed.pages.facebookManual.id)).toContain("4 days agoManual");
    expect(cells(seed.pages.neverListed.id)).toEqual([
      "TikTok",
      "Added",
      "—",
      "—",
      "—",
      "—",
      "0",
      "Never",
      "Weekly",
      "",
    ]);
    expect(cells(seed.pages.paused.id).at(-2)).toBe("Paused");
    expect(cells(seed.pages.archived.id).at(-2)).toBe("Archived");
    expect(
      within(row(seed.pages.tiktok.id)).getByRole("link", { name: "@mildly.elsewhere (TikTok)" }),
    ).toHaveAttribute("href", `${PAGES}/${seed.pages.tiktok.id}`);
    expect(within(row(seed.pages.instagramLimited.id)).getByText("Limited source")).toHaveAttribute(
      "title",
      "12 newest posts and 12 newest reels, no dates",
    );
  });

  it("adds pages by link or handle and shows them at once", async () => {
    const { db } = researchSetup();
    const requests = recordRequests();
    const { user } = renderApp(PAGES, db);
    await screen.findByRole("table", { name: "Research pages" });

    await user.click(screen.getByRole("button", { name: "Add page" }));
    const dialog = await screen.findByRole("dialog", { name: "Add pages" });
    const box = within(dialog).getByLabelText("Links or @handles");
    await user.type(box, "@cleoabram{Enter}https://example.com/x");
    await user.click(within(dialog).getByRole("button", { name: "Add pages" }));

    const preview = within(dialog).getByRole("list", { name: "Pages to add" });
    expect(within(preview).getByText("Pick the platform for a handle.")).toBeVisible();
    expect(within(preview).getByText("Paste a profile link or an @handle.")).toBeVisible();
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "2 lines can't be added. Fix the marked lines.",
    );
    expect(requests.some((request) => request.method === "POST")).toBe(false);

    await user.clear(box);
    await user.type(box, "@cleoabram{Enter}https://www.youtube.com/@veritasium");
    await user.click(within(dialog).getByRole("combobox", { name: "Platform for handles" }));
    await user.click(await screen.findByRole("option", { name: "TikTok" }));
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Add pages" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const table = screen.getByRole("table", { name: "Research pages" });
    expect(within(table).getByRole("link", { name: "@cleoabram (TikTok)" })).toBeVisible();
    expect(within(table).getByRole("link", { name: "@veritasium (YouTube)" })).toBeVisible();
    const post = requests.find((request) => request.method === "POST");
    expect(post?.body).toEqual({
      pages: [
        { input: "@cleoabram", platform: "tiktok" },
        { input: "https://www.youtube.com/@veritasium" },
      ],
    });
  });

  it("names the line of a page the workspace already has", async () => {
    const { db } = researchSetup();
    const { user } = renderApp(PAGES, db);
    await screen.findByRole("table", { name: "Research pages" });
    await user.click(screen.getByRole("button", { name: "Add page" }));
    const dialog = await screen.findByRole("dialog", { name: "Add pages" });
    await user.type(
      within(dialog).getByLabelText("Links or @handles"),
      "https://www.tiktok.com/@newone{Enter}https://www.tiktok.com/@mildly.elsewhere",
    );
    await user.click(within(dialog).getByRole("button", { name: "Add pages" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Line 2: the workspace already has this page.",
    );
  });

  it("pauses and removes selected pages", async () => {
    const { db, seed, store } = researchSetup();
    const { user } = renderApp(PAGES, db);
    const table = await screen.findByRole("table", { name: "Research pages" });
    expect(screen.getByText("Select pages to refresh, pause or remove them.")).toBeVisible();

    await user.click(
      within(table).getByRole("checkbox", { name: "Select @animagraffs (YouTube)" }),
    );
    expect(screen.getByText("1 selected")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() =>
      expect(store.pages.find((page) => page.id === seed.pages.youtube.id)?.status).toBe("paused"),
    );

    await user.click(within(table).getByRole("checkbox", { name: "Select @gearheads (X)" }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove @gearheads?" });
    await user.click(within(confirm).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("table", { name: "Research pages" })).queryByRole("link", {
          name: "@gearheads (X)",
        }),
      ).not.toBeInTheDocument(),
    );
    expect(store.pages.some((page) => page.id === seed.pages.listFailed.id)).toBe(false);
  });

  it("refreshes selected pages now, skipping those that can't be", async () => {
    const { db, seed, store } = researchSetup();
    const { user } = renderApp(PAGES, db);
    const table = await screen.findByRole("table", { name: "Research pages" });
    await user.click(
      within(table).getByRole("checkbox", { name: "Select @animagraffs (YouTube)" }),
    );
    await user.click(
      within(table).getByRole("checkbox", { name: "Select @mildly.elsewhere (TikTok)" }),
    );
    await user.click(screen.getByRole("button", { name: "Refresh now" }));
    expect(await screen.findByText("1 page is being listed")).toBeVisible();
    expect(screen.getByText(/Skipped @mildly.elsewhere/)).toBeVisible();
    const youtube = store.pages.find((page) => page.id === seed.pages.youtube.id);
    expect(youtube?.activeScan?.kind).toBe("refresh");
  });

  it("acts on one page from its menu: cadence, pause, copy and remove with a confirmation", async () => {
    const { db, seed, store } = researchSetup();
    const { user } = renderApp(PAGES, db);
    const table = await screen.findByRole("table", { name: "Research pages" });
    const more = () =>
      within(table).getByRole("button", { name: "More for @animagraffs (YouTube)" });

    await user.click(more());
    (await screen.findByRole("menuitem", { name: "Refresh cadence" })).focus();
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("menuitemradio", { name: "Weekly" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(screen.getByRole("menuitemradio", { name: "Daily" }));
    await waitFor(() =>
      expect(store.pages.find((page) => page.id === seed.pages.youtube.id)?.refreshCadence).toBe(
        "daily",
      ),
    );

    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Pause" }));
    await waitFor(() =>
      expect(store.pages.find((page) => page.id === seed.pages.youtube.id)?.status).toBe("paused"),
    );

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith(seed.pages.youtube.profileUrl);

    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Remove…" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove @animagraffs?" });
    await user.click(within(confirm).getByRole("button", { name: "Keep" }));
    expect(store.pages.some((page) => page.id === seed.pages.youtube.id)).toBe(true);

    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Remove…" }));
    await user.click(
      within(await screen.findByRole("alertdialog", { name: "Remove @animagraffs?" })).getByRole(
        "button",
        { name: "Remove" },
      ),
    );
    await waitFor(() =>
      expect(store.pages.some((page) => page.id === seed.pages.youtube.id)).toBe(false),
    );
  });

  it("opens the same menu on a right-click of the row", async () => {
    const { db, seed } = researchSetup();
    const { user } = renderApp(PAGES, db);
    const table = await screen.findByRole("table", { name: "Research pages" });
    const row = within(table)
      .getAllByRole("row")
      .find((entry) => entry.dataset.pageId === seed.pages.facebookManual.id) as HTMLElement;
    await user.pointer({ keys: "[MouseRight]", target: row });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Open on platform" })).toBeVisible();
    expect(
      within(menu).getByRole("menuitem", { name: /Refresh now \(facebook pages take/ }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("says where a page came from and who added it", async () => {
    const { db } = researchSetup();
    const { user } = renderApp(PAGES, db);
    const table = await screen.findByRole("table", { name: "Research pages" });
    const [source] = within(table).getAllByText("Added");
    await user.hover(source as HTMLElement);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/Added by hand by Nadia Perera/);
  });
});
