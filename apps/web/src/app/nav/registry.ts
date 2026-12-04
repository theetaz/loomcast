import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { FileRouteTypes } from "@/routeTree.gen";

type RoutePath = FileRouteTypes["to"];

/** Pages of the open workspace with no other path parameters, such as `/w/$workspace/calendar`. */
export type WorkspaceNavPath = Exclude<
  Extract<RoutePath, "/w/$workspace" | `/w/$workspace/${string}`>,
  `/w/$workspace/${string}$${string}`
>;

/**
 * Pages a sidebar item can open: any route without path parameters, or a page of the open
 * workspace, whose `$workspace` the menu fills in.
 */
export type NavPath = Exclude<RoutePath, `${string}$${string}`> | WorkspaceNavPath;

/**
 * Where an item sits, in display order. In a workspace the sidebar shows `home` (the Overview, no
 * heading), then the work, the daily jobs first: `publish` (the Library, its review, the schedule
 * and the results, with the channels under them), `studio` (where content is made: projects, chat,
 * skills and tools) and `plan` (notes, research and series); then `workspace` (its settings, no
 * heading). `portfolio` takes the place of all of these when the sidebar shows all workspaces at
 * once. `app` sits below a line at the foot: pages that are the same in every workspace.
 */
export const NAV_SECTIONS = [
  "home",
  "publish",
  "studio",
  "plan",
  "workspace",
  "portfolio",
  "app",
] as const;

export type NavSection = (typeof NAV_SECTIONS)[number];

/** What a badge sees: the workspace the sidebar works in. */
export interface NavBadgeProps {
  workspaceId: string;
}

/**
 * A tab of an item's page that the command palette lists as its own row, such as Missed posts under
 * Review. The sidebar shows only the item.
 */
export interface NavView {
  id: string;
  label: string;
  /** The row's second line in the command palette. */
  description: string;
  /** The tab's page: the item's `to` or one of its `activeOn` pages. */
  to: WorkspaceNavPath;
  /** Search that opens the tab, such as `{ tab: "missed" }`. */
  search?: Readonly<Record<string, string>>;
  /** Extra words the command palette matches, such as the tab's old name. */
  keywords?: readonly string[];
}

/**
 * One sidebar item. Each file in `./items` exports one as `item`, so a feature adds itself to the
 * sidebar by adding a file instead of editing a shared list.
 */
export interface NavItem {
  id: string;
  label: string;
  /** One line about the page: the row's tooltip and its second line in the command palette. */
  description: string;
  icon: LucideIcon;
  /** Items sort by `order` within their section, lowest first. */
  order: number;
  section: NavSection;
  /**
   * The page it opens. An item without one is shown disabled with a "Soon" badge, for screens that
   * are planned but not built yet.
   */
  to?: NavPath;
  /**
   * Shown only while the sidebar works across all workspaces, such as the app-wide Skills
   * catalogue, whose workspace's own copy sits in Studio.
   */
  outsideWorkspaceOnly?: boolean;
  /** Active only on `to` itself, not on the pages below it. */
  exact?: boolean;
  /** Other workspace pages the row is also active on, such as the other tabs of its page. */
  activeOn?: readonly WorkspaceNavPath[];
  /** Extra words the command palette matches, such as the page's old names. */
  keywords?: readonly string[];
  /** Tabs of the page that the command palette lists as rows of their own. */
  views?: readonly NavView[];
  /** Rendered at the end of the row, such as a count. Renders nothing when there is nothing to say. */
  badge?: ComponentType<NavBadgeProps>;
}

const modules = import.meta.glob<{ item: NavItem }>("./items/*.ts", { eager: true });

function byOrder(a: NavItem, b: NavItem): number {
  return a.order - b.order || a.id.localeCompare(b.id);
}

function bySectionThenOrder(a: NavItem, b: NavItem): number {
  return NAV_SECTIONS.indexOf(a.section) - NAV_SECTIONS.indexOf(b.section) || byOrder(a, b);
}

/** Every sidebar item, in display order: by section, then by order within it. */
export const navItems: readonly NavItem[] = Object.values(modules)
  .map((module) => module.item)
  .sort(bySectionThenOrder);

/** The items of one section, in display order. */
export function navSection(items: readonly NavItem[], section: NavSection): NavItem[] {
  return items.filter((item) => item.section === section).sort(byOrder);
}

/** Whether `path` opens a page of the open workspace. */
export function isWorkspacePath(path: NavPath): path is WorkspaceNavPath {
  return path === "/w/$workspace" || path.startsWith("/w/$workspace/");
}

/** The address of `path` in the workspace `param` (a slug or id), with `search` when given. */
export function navHref(
  path: NavPath,
  param: string | null,
  search?: Readonly<Record<string, string>>,
): string {
  const href = param === null ? path : path.replace("$workspace", param);
  const query = search ? new URLSearchParams(search).toString() : "";
  return query ? `${href}?${query}` : href;
}
