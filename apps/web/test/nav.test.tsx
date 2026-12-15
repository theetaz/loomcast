import { routes } from "@loomcast/contracts";
import { SidebarProvider } from "@loomcast/ui/components/sidebar";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { FileIcon } from "lucide-react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { NavMenu } from "@/app/nav/NavMenu";
import { NAV_SECTIONS, type NavItem, navHref, navItems, navSection } from "@/app/nav/registry";
import { APPROVALS_PAGE_SIZE_DEFAULT } from "@/features/approvals/queries";
import { LAST_SCOPE_KEY, LAST_WORKSPACE_KEY } from "@/features/workspace/home";
import { mockChannel, mockPost } from "@/mocks/calendar";
import { mockContentItem, updateContentItem } from "@/mocks/content";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { fakeStream } from "./support/live";
import { currentPath, renderApp } from "./support/render";

const RUST = "rust-in-60-seconds";

/** Two active workspaces (Rust the most recently updated) and an archived one. */
function workspacesDb() {
  const rust = mockWorkspace({
    name: "Rust in 60 seconds",
    slug: RUST,
    color: "ember",
    updatedAt: "2026-10-12T09:00:00.000Z",
  });
  const agents = mockWorkspace({
    name: "Agents for small teams",
    slug: "agents-for-small-teams",
    updatedAt: "2026-10-11T09:00:00.000Z",
  });
  const shell = mockWorkspace({
    name: "Shell one-liners",
    slug: "shell-one-liners",
    status: "archived",
    updatedAt: "2026-10-13T09:00:00.000Z",
  });
  const db = createMockDb({ signedIn: true, workspaces: [rust, agents, shell] });
  return { db, rust, agents, shell };
}

function sidebar() {
  return screen.findByRole("navigation", { name: "Workspace" });
}

/** The count badges of the sidebar's rows, leaving out the "Soon" of planned rows. */
function counts(nav: HTMLElement) {
  return [...nav.querySelectorAll("[data-sidebar=menu-badge]")].filter(
    (badge) => badge.textContent !== "Soon",
  );
}

/** The sidebar once the open workspace has loaded and its pages are linked. */
async function workspaceSidebar() {
  const nav = await sidebar();
  await within(nav).findByRole("link", { name: "Overview" });
  return nav;
}

describe("sidebar navigation registry", () => {
  it("loads every item file once, sorted by section, then by order within it", () => {
    const ids = navItems.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    const bySection = Object.fromEntries(
      NAV_SECTIONS.map((section) => [
        section,
        navSection(navItems, section).map((item) => item.id),
      ]),
    );
    expect(bySection).toEqual({
      home: ["overview"],
      publish: ["library", "review", "calendar", "analytics"],
      studio: ["projects", "chat", "studio-skills", "tools"],
      plan: ["knowledge", "research", "series"],
      workspace: ["workspace-settings"],
      portfolio: ["portfolio"],
      app: ["guide", "skills", "all-tools", "settings"],
    });
    expect(ids).toEqual(Object.values(bySection).flat());
  });

  it("describes every item and opens every view on a page of its item", () => {
    for (const item of navItems) {
      expect(item.description.trim(), item.id).not.toBe("");
      for (const view of item.views ?? []) {
        expect(view.description.trim(), view.id).not.toBe("");
        expect([item.to, ...(item.activeOn ?? [])], view.id).toContain(view.to);
      }
    }
  });

  it("breaks order ties within a section by id", () => {
    const item = (id: string, order: number, section: NavItem["section"]): NavItem => ({
      id,
      label: id,
      description: id,
      icon: FileIcon,
      order,
      section,
    });
    const items = [
      item("b", 1, "studio"),
      item("a", 1, "studio"),
      item("z", 0, "app"),
      item("c", 0, "studio"),
    ];
    expect(navSection(items, "studio").map((entry) => entry.id)).toEqual(["c", "a", "b"]);
    expect(navSection(items, "app").map((entry) => entry.id)).toEqual(["z"]);
  });

  it("adds the search of a view to its address", () => {
    expect(navHref("/w/$workspace/review", RUST, { tab: "missed" })).toBe(
      `/w/${RUST}/review?tab=missed`,
    );
    expect(navHref("/w/$workspace/review", RUST)).toBe(`/w/${RUST}/review`);
    expect(navHref("/guide", null)).toBe("/guide");
  });

  it("renders items without a page as disabled with a Soon badge", () => {
    const items: NavItem[] = [
      {
        id: "later",
        label: "Later",
        description: "Later",
        icon: FileIcon,
        order: 0,
        section: "plan",
      },
    ];
    render(
      <SidebarProvider>
        <NavMenu section="plan" items={items} />
      </SidebarProvider>,
    );
    const button = screen.getByRole("button", { name: "Later" });
    expect(button).toBeDisabled();
    expect(button.closest("li")).toHaveTextContent("Soon");
  });
});

describe("app sidebar", () => {
  it("links the open workspace's pages, then the pages that are the same everywhere", async () => {
    const { db } = workspacesDb();
    renderApp(`/w/${RUST}`, db);
    const nav = await workspaceSidebar();

    const href = (name: string) => within(nav).getByRole("link", { name }).getAttribute("href");
    expect(href("Overview")).toBe(`/w/${RUST}`);
    expect(href("Library")).toBe(`/w/${RUST}/library`);
    expect(href("Review")).toBe(`/w/${RUST}/review`);
    expect(href("Calendar")).toBe(`/w/${RUST}/calendar`);
    expect(href("Analytics")).toBe(`/w/${RUST}/analytics`);
    expect(href("Projects")).toBe(`/w/${RUST}/studio/projects`);
    expect(href("Chat")).toBe(`/w/${RUST}/chat`);
    expect(href("Skills")).toBe(`/w/${RUST}/studio/skills`);
    expect(href("Tools")).toBe(`/w/${RUST}/studio/tools`);
    expect(href("Knowledge")).toBe(`/w/${RUST}/kb`);
    expect(href("Research")).toBe(`/w/${RUST}/research`);
    expect(href("Series")).toBe(`/w/${RUST}/series`);
    expect(href("Workspace settings")).toBe(`/w/${RUST}/settings`);
    expect(href("Guide")).toBe("/guide");
    expect(href("Account settings")).toBe("/settings");
    // The app-wide catalogue gives way to Studio's copy inside a workspace.
    expect(within(nav).getAllByRole("link", { name: "Skills" })).toHaveLength(1);
    expect(within(nav).getAllByRole("link", { name: "Tools" })).toHaveLength(1);
    for (const name of [
      "Approvals",
      "Videos",
      "Production",
      "Ideas chat",
      "Agent skills",
      "Skills & tools",
    ]) {
      expect(within(nav).queryByRole("link", { name })).not.toBeInTheDocument();
    }
    expect(within(nav).getByRole("region", { name: "System status" })).toBeInTheDocument();
  });

  it.each([
    { facebook: true, instagram: true, expected: "Dry run" },
    { facebook: false, instagram: true, expected: "Mixed" },
    { facebook: false, instagram: false, expected: "Live" },
  ])(
    "shows $expected for the workspace on a live server",
    async ({ facebook, instagram, expected }) => {
      const { db, rust } = workspacesDb();
      db.publisher = { mode: "live", enabled: true, lastTickAt: null };
      const channel = { workspaceId: rust.id, status: "active", connected: true } as const;
      db.channels.push(
        mockChannel({ ...channel, platform: "facebook", displayName: "Page", dryRun: facebook }),
        mockChannel({ ...channel, platform: "instagram", displayName: "IG", dryRun: instagram }),
      );
      renderApp(`/w/${RUST}`, db);
      const status = within(await workspaceSidebar()).getByRole("region", {
        name: "System status",
      });
      expect(await within(status).findByRole("link", { name: /^Publishing/ })).toHaveTextContent(
        `Publishing${expected}`,
      );
    },
  );

  it("keeps the publishing status row, as unknown, when the server can't be asked", async () => {
    const { db } = workspacesDb();
    renderApp(`/w/${RUST}`, db, [
      http.get(`*${routes["publisher.status"].path}`, () =>
        HttpResponse.json({ error: { code: "internal", message: "Down." } }, { status: 500 }),
      ),
    ]);
    const nav = await workspaceSidebar();
    const status = within(nav).getByRole("region", { name: "System status" });
    expect(await within(status).findByRole("link", { name: /^Publishing/ })).toHaveTextContent(
      "PublishingUnknown",
    );
  });

  it("groups the workspace's pages as Publish, Studio and Plan, above the general pages", async () => {
    const { db } = workspacesDb();
    renderApp(`/w/${RUST}`, db);
    const nav = await workspaceSidebar();
    await within(nav).findByRole("list", { name: "Channels" });

    expect(
      within(nav)
        .getAllByRole("list")
        .flatMap((list) => list.getAttribute("aria-label") ?? []),
    ).toEqual([
      "Overview",
      "Publish",
      "Channels",
      "Studio",
      "Plan",
      "Workspace settings",
      "General",
    ]);
    const rows = (name: string) =>
      within(within(nav).getByRole("list", { name }))
        .getAllByRole("link")
        .map((link) => link.textContent);
    expect(rows("Publish")).toEqual(["Library", "Review", "Calendar", "Analytics"]);
    expect(rows("Studio")).toEqual(["Projects", "Chat", "Skills", "Tools"]);
    expect(rows("Plan")).toEqual(["Knowledge", "Research", "Series"]);
    expect(rows("General")).toEqual(["Guide", "Account settings"]);
    // A line keeps the workspace's pages apart from the general ones.
    const general = within(nav).getByRole("list", { name: "General" });
    expect(general.parentElement?.querySelector("[data-sidebar=separator]")).not.toBeNull();
  });

  it("describes a row in a tooltip on focus", async () => {
    const { db } = workspacesDb();
    renderApp(`/w/${RUST}`, db);
    const nav = await workspaceSidebar();

    const review = within(nav).getByRole("link", { name: "Review" });
    act(() => review.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Approve videos or send them back before they post.",
    );
    // The tooltip describes the row; it does not rename it.
    expect(within(nav).getByRole("link", { name: "Review" })).toBe(review);
  });

  it("keeps working in the remembered workspace outside one", async () => {
    const { db, agents } = workspacesDb();
    window.localStorage.setItem(LAST_WORKSPACE_KEY, agents.id);
    renderApp("/settings/devices", db);
    const nav = await sidebar();

    expect(
      await within(nav).findByRole("button", { name: /Workspace: Agents for small teams/ }),
    ).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Calendar" })).toHaveAttribute(
      "href",
      "/w/agents-for-small-teams/calendar",
    );
  });

  it("offers to add a channel to the workspace while it has none", async () => {
    const { db, agents } = workspacesDb();
    // Another workspace's channel never shows here.
    db.channels.push(
      mockChannel({ workspaceId: agents.id, platform: "threads", displayName: "Agents" }),
    );
    renderApp(`/w/${RUST}`, db);
    const nav = await sidebar();
    const channels = await within(nav).findByRole("list", { name: "Channels" });
    expect(await within(channels).findByRole("link", { name: "Add a channel" })).toHaveAttribute(
      "href",
      `/w/${RUST}/settings/channels`,
    );
    expect(within(nav).getByRole("link", { name: "Manage channels" })).toHaveAttribute(
      "href",
      `/w/${RUST}/settings/channels`,
    );
    expect(within(nav).queryByText("Agents")).not.toBeInTheDocument();
  });

  it("lists the workspace's channels by platform, each opening its calendar filtered to it", async () => {
    const { db, rust, agents } = workspacesDb();
    const threads = mockChannel({
      workspaceId: rust.id,
      platform: "threads",
      displayName: "Rust threads",
    });
    const x = mockChannel({ workspaceId: rust.id, platform: "x", displayName: "Rust on X" });
    const facebook = mockChannel({
      workspaceId: rust.id,
      platform: "facebook",
      displayName: "Rust Page",
      connected: true,
      status: "needs_reauth",
    });
    const elsewhere = mockChannel({
      workspaceId: agents.id,
      platform: "instagram",
      displayName: "@agents",
    });
    db.channels.push(threads, x, facebook, elsewhere);
    renderApp(`/w/${RUST}`, db);
    const nav = await sidebar();
    const channels = await within(nav).findByRole("list", { name: "Channels" });
    await within(channels).findByRole("link", { name: /Rust Page/ });
    expect(
      within(channels)
        .getAllByRole("link")
        .map((link) => link.getAttribute("aria-label")),
    ).toEqual([
      "Rust Page (Facebook), needs reconnecting",
      "Rust threads (Threads)",
      "Rust on X (X), dry-run only",
    ]);
    expect(within(channels).getByRole("link", { name: /Rust threads/ })).toHaveAttribute(
      "href",
      `/w/${RUST}/calendar?channels=${threads.id}`,
    );
  });

  it("shows no tooltips in the phone's sheet, whose rows are touch-sized", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 500 });
    try {
      const { db } = workspacesDb();
      const { user } = renderApp(`/w/${RUST}`, db);
      await user.click(await screen.findByRole("button", { name: "Toggle Sidebar" }));
      const nav = await workspaceSidebar();

      const review = within(nav).getByRole("link", { name: "Review" });
      expect(review).toHaveClass("max-md:min-h-11");
      act(() => review.focus());
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("counts the workspace's videos waiting for review on Review alone", async () => {
    const { db, rust, agents } = workspacesDb();
    for (const [workspace, title] of [
      [rust, "Moves explained"],
      [rust, "Slices without the confusion"],
      [agents, "Hand-offs"],
    ] as const) {
      const { item, versions } = mockContentItem({
        workspaceId: workspace.id,
        title,
        state: "review",
      });
      db.contentItems.push(item);
      db.contentVersions.push(...versions);
    }
    // A missed post is not a video waiting for review.
    const published = mockContentItem({ workspaceId: rust.id, title: "Old", state: "approved" });
    db.contentItems.push(published.item);
    db.contentVersions.push(...published.versions);
    const channel = mockChannel({ workspaceId: rust.id, platform: "threads", displayName: "Rust" });
    db.channels.push(channel);
    db.posts.push(
      mockPost({
        item: published.item,
        channel,
        scheduledAt: new Date(Date.now() - 3_600_000).toISOString(),
        status: "missed",
      }),
    );
    renderApp(`/w/${RUST}`, db);
    const nav = await workspaceSidebar();

    const review = within(nav).getByRole("link", { name: "Review" }).closest("li");
    await waitFor(() => expect(review).toHaveTextContent("Review, 2 waiting for review"));
    expect(counts(nav)).toHaveLength(1);
  });

  it("counts every video waiting, past the first page, and nothing at zero", async () => {
    const { db, rust } = workspacesDb();
    renderApp(`/w/${RUST}`, db);
    let nav = await workspaceSidebar();
    expect(counts(nav)).toEqual([]);

    cleanup();
    for (let index = 0; index < APPROVALS_PAGE_SIZE_DEFAULT + 3; index += 1) {
      const { item, versions } = mockContentItem({
        workspaceId: rust.id,
        title: `Video ${index}`,
        state: "review",
      });
      db.contentItems.push(item);
      db.contentVersions.push(...versions);
    }
    renderApp(`/w/${RUST}`, db);
    nav = await workspaceSidebar();
    const review = within(nav).getByRole("link", { name: "Review" }).closest("li");
    await waitFor(() =>
      expect(review).toHaveTextContent(
        `Review, ${APPROVALS_PAGE_SIZE_DEFAULT + 3} waiting for review`,
      ),
    );
  });

  it("follows a decision taken elsewhere in the Review count", async () => {
    const { db, rust } = workspacesDb();
    const waiting = ["Moves explained", "Slices without the confusion"].map((title) => {
      const { item, versions } = mockContentItem({ workspaceId: rust.id, title, state: "review" });
      db.contentItems.push(item);
      db.contentVersions.push(...versions);
      return item;
    });
    const stream = fakeStream(db);
    renderApp(`/w/${RUST}/calendar`, db, [], { createEventSource: stream.factory });
    const nav = await workspaceSidebar();
    const review = within(nav).getByRole("link", { name: "Review" }).closest("li");
    await waitFor(() => expect(review).toHaveTextContent("Review, 2 waiting for review"));

    act(() => {
      updateContentItem(db, waiting[0]?.id ?? "", (item) => {
        item.state = "approved";
      });
    });
    await waitFor(() => expect(review).toHaveTextContent("Review, 1 waiting for review"));
  });

  it("marks the open page, and Projects on the Production board", async () => {
    const { db } = workspacesDb();
    const { user, router } = renderApp(`/w/${RUST}`, db);
    const nav = await sidebar();
    await user.click(await within(nav).findByRole("link", { name: "Library" }));

    await screen.findByRole("heading", { name: "Library", level: 1 });
    expect(router.state.location.pathname).toBe(`/w/${RUST}/library`);
    const library = within(nav).getByRole("link", { name: "Library" });
    expect(library).toHaveAttribute("data-active", "true");
    expect(library).toHaveAttribute("aria-current", "page");
    const overview = within(nav).getByRole("link", { name: "Overview" });
    expect(overview).not.toHaveAttribute("data-active", "true");
    expect(overview).not.toHaveAttribute("aria-current");

    // The Production board is Projects' Board tab: the row stays the current place there.
    await user.click(within(nav).getByRole("link", { name: "Skills" }));
    await screen.findByRole("heading", { name: "Skills", level: 1 });
    expect(router.state.location.pathname).toBe(`/w/${RUST}/studio/skills`);
    expect(within(nav).getByRole("link", { name: "Skills" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await router.navigate({ to: "/w/$workspace/production", params: { workspace: RUST } });
    await screen.findByRole("heading", { name: "Projects", level: 1 });
    const projects = within(nav).getByRole("link", { name: "Projects" });
    await waitFor(() => expect(projects).toHaveAttribute("aria-current", "true"));
    expect(projects).toHaveAttribute("data-active", "true");
    expect(within(nav).getByRole("link", { name: "Library" })).not.toHaveAttribute(
      "data-active",
      "true",
    );
  });

  it("opens the review queue from the address", async () => {
    const { db } = workspacesDb();
    renderApp(`/w/${RUST}/review`, db);
    expect(await screen.findByRole("heading", { name: "Review", level: 1 })).toBeInTheDocument();
    expect(await screen.findByText("Nothing to review")).toBeInTheDocument();
  });

  it("starts the breadcrumbs at the workspace", async () => {
    const { db } = workspacesDb();
    renderApp(`/w/${RUST}/calendar`, db);
    const trail = await screen.findByRole("navigation", { name: "Breadcrumb" });
    await waitFor(() =>
      expect(
        within(trail)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["RRust in 60 seconds", "Calendar"]),
    );
    expect(within(trail).getByRole("link", { name: /Rust in 60 seconds/ })).toHaveAttribute(
      "href",
      `/w/${RUST}`,
    );
  });
});

describe("workspace switcher", () => {
  it("lists the active workspaces, marks the open one and switches", async () => {
    const { db } = workspacesDb();
    const { user, router } = renderApp(`/w/${RUST}/calendar`, db);
    const nav = await sidebar();

    await user.click(
      await within(nav).findByRole("button", { name: /Workspace: Rust in 60 seconds/ }),
    );
    const menu = await screen.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "All workspaces",
      "RRust in 60 seconds, open",
      "AAgents for small teams",
      "New workspace…",
    ]);
    expect(within(menu).queryByText("Shell one-liners")).not.toBeInTheDocument();

    await user.click(within(menu).getByRole("menuitem", { name: /Agents for small teams/ }));
    await screen.findByRole("heading", { name: "Agents for small teams", level: 1 });
    expect(router.state.location.pathname).toBe("/w/agents-for-small-teams");
    expect(window.localStorage.getItem(LAST_WORKSPACE_KEY)).toBe(db.workspaces[1]?.id);
  });

  it("works from the keyboard and opens the new workspace dialog", async () => {
    const { db } = workspacesDb();
    const { user } = renderApp(`/w/${RUST}`, db);
    const nav = await sidebar();
    const trigger = await within(nav).findByRole("button", {
      name: /Workspace: Rust in 60 seconds/,
    });

    trigger.focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitem", { name: "New workspace…" }));

    expect(await screen.findByRole("dialog", { name: "New workspace" })).toBeInTheDocument();
  });
});

describe("all workspaces sidebar", () => {
  it("lists the portfolio's pages and every active workspace instead of one workspace", async () => {
    const { db } = workspacesDb();
    renderApp("/workspaces", db);
    const nav = await screen.findByRole("navigation", { name: "All workspaces" });

    expect(
      await within(nav).findByRole("button", { name: "All workspaces. Switch workspace" }),
    ).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      "/workspaces",
    );
    const list = await within(nav).findByRole("list", { name: "Workspaces" });
    const links = await within(list).findAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/w/agents-for-small-teams",
      `/w/${RUST}`,
    ]);
    expect(within(nav).queryByText("Shell one-liners")).not.toBeInTheDocument();
    expect(within(nav).queryByRole("list", { name: "Channels" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Calendar" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Workspace settings" })).not.toBeInTheDocument();
    for (const name of ["Publish", "Studio", "Plan"]) {
      expect(within(nav).queryByRole("list", { name })).not.toBeInTheDocument();
    }
    expect(
      within(within(nav).getByRole("list", { name: "General" }))
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Guide", "Skills", "Tools", "Account settings"]);
    expect(within(nav).getByRole("link", { name: "Tools" })).toHaveAttribute("href", "/tools");
    for (const name of ["Guide", "Skills", "Account settings"]) {
      expect(within(nav).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(within(nav).getByRole("link", { name: "Skills" })).toHaveAttribute("href", "/skills");
  });

  it("marks a workspace that needs attention", async () => {
    const { db, agents } = workspacesDb();
    db.channels.push(
      mockChannel({
        workspaceId: agents.id,
        platform: "instagram",
        displayName: "Agents",
        status: "active",
      }),
    );
    const waiting = mockContentItem({ workspaceId: agents.id, title: "Waiting", state: "review" });
    db.contentItems.push(waiting.item);
    db.contentVersions.push(...waiting.versions);
    renderApp("/workspaces", db);
    const nav = await screen.findByRole("navigation", { name: "All workspaces" });

    expect(
      await within(nav).findByRole("link", { name: /Agents for small teams, needs attention/ }),
    ).toBeInTheDocument();
  });

  it("goes back to all workspaces from the app's home, and into one from the list", async () => {
    const { db } = workspacesDb();
    const { user, router } = renderApp("/workspaces", db);
    const nav = await screen.findByRole("navigation", { name: "All workspaces" });
    await waitFor(() => expect(window.localStorage.getItem(LAST_SCOPE_KEY)).toBe("all"));

    await user.click(await within(nav).findByRole("link", { name: "Agents for small teams" }));
    await screen.findByRole("heading", { name: "Agents for small teams", level: 1 });
    expect(await sidebar()).toBeInTheDocument();
    expect(window.localStorage.getItem(LAST_SCOPE_KEY)).toBe("workspace");

    window.localStorage.setItem(LAST_SCOPE_KEY, "all");
    await router.navigate({ to: "/" });
    await waitFor(() => expect(currentPath(router)).toBe("/workspaces"));
  });
});

describe("opening the app", () => {
  it("opens the remembered workspace", async () => {
    const { db, agents } = workspacesDb();
    window.localStorage.setItem(LAST_WORKSPACE_KEY, agents.id);
    const { router } = renderApp("/", db);

    await screen.findByRole("heading", { name: "Agents for small teams", level: 1 });
    expect(currentPath(router)).toBe("/w/agents-for-small-teams");
  });

  it("opens the most recent active workspace when the remembered one is archived", async () => {
    const { db, shell } = workspacesDb();
    window.localStorage.setItem(LAST_WORKSPACE_KEY, shell.id);
    const { router } = renderApp("/", db);

    await screen.findByRole("heading", { name: "Rust in 60 seconds", level: 1 });
    expect(currentPath(router)).toBe(`/w/${RUST}`);
    expect(window.localStorage.getItem(LAST_WORKSPACE_KEY)).toBe(db.workspaces[0]?.id);
  });

  it("opens the workspace list when there is no workspace", async () => {
    const { router } = renderApp("/", createMockDb({ signedIn: true }));

    expect(await screen.findByText("No workspaces yet")).toBeInTheDocument();
    expect(currentPath(router)).toBe("/workspaces");
  });

  it("swaps a workspace id in the address for its slug", async () => {
    const { db, agents } = workspacesDb();
    const { router } = renderApp(`/w/${agents.id}/calendar?view=month`, db);

    await waitFor(() =>
      expect(currentPath(router)).toBe("/w/agents-for-small-teams/calendar?view=month"),
    );
  });
});

describe("old addresses", () => {
  it("moves project and workspace pages under /w", async () => {
    const { db } = workspacesDb();
    const { router } = renderApp(`/projects/${RUST}/kb`, db);
    await screen.findByRole("heading", { name: "Knowledge", level: 1 });
    expect(currentPath(router)).toBe(`/w/${RUST}/kb`);
  });

  it("keeps the search of an old workspace address", async () => {
    const { db } = workspacesDb();
    const { router } = renderApp(`/workspaces/${RUST}/kb?kind=decision`, db);
    await screen.findByRole("heading", { name: "Knowledge", level: 1 });
    expect(currentPath(router)).toBe(`/w/${RUST}/kb?kind=decision`);
  });

  it("opens top-level pages in the remembered workspace, keeping their search", async () => {
    const { db, agents } = workspacesDb();
    window.localStorage.setItem(LAST_WORKSPACE_KEY, agents.id);
    const { router } = renderApp("/calendar?view=month", db);

    await screen.findByRole("heading", { name: "Calendar", level: 1 });
    expect(currentPath(router)).toBe("/w/agents-for-small-teams/calendar?view=month");
  });

  it("opens an old item address in the item's workspace", async () => {
    const { db, agents } = workspacesDb();
    const { item, versions } = mockContentItem({ workspaceId: agents.id, title: "Hand-offs" });
    db.contentItems.push(item);
    db.contentVersions.push(...versions);
    const { router } = renderApp(`/content/${item.id}`, db);

    await screen.findByRole("heading", { name: "Hand-offs", level: 1 });
    expect(currentPath(router)).toBe(`/w/agents-for-small-teams/content/${item.id}`);
  });
});
