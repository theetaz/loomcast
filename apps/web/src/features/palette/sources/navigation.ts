import { CompassIcon, FolderIcon } from "lucide-react";
import { isWorkspacePath, navHref, navItems } from "@/app/nav/registry";
import { visibleSettingsItems } from "@/features/settings-nav/registry";
import { rankByMatch } from "../match";
import type { PaletteItem, PaletteSource } from "../types";

type NavRow = PaletteItem & { keywords?: readonly string[] };

/**
 * Every page of the sidebar, in its order and with its description, and the tabs a page lists as
 * rows of their own (Production, Missed posts): the open workspace's pages while one is open, the
 * pages that are the same everywhere always. Then the workspace list and every account settings
 * section the user may open. Keywords keep old names working ("approvals" finds Review).
 */
export const source: PaletteSource = {
  id: "navigation",
  heading: "Go to",
  order: 40,
  icon: CompassIcon,
  useItems: ({ query, me, workspace }) => {
    const pages: NavRow[] = navItems.flatMap((item): NavRow[] => {
      // The portfolio's Overview is the "All workspaces" row below.
      if (!item.to || item.section === "portfolio") return [];
      // The app-wide catalogues give way to the open workspace's own copies in Studio.
      if (item.outsideWorkspaceOnly && workspace) return [];
      if (!isWorkspacePath(item.to)) {
        return [
          {
            id: `nav:${item.to}`,
            label: item.label,
            icon: item.icon,
            href: item.to,
            secondary: item.description,
            keywords: item.keywords,
          },
        ];
      }
      if (!workspace) return [];
      const inWorkspace = { meta: workspace.name, recentDetail: workspace.name };
      return [
        {
          id: `nav:${item.to}`,
          label: item.label,
          icon: item.icon,
          href: navHref(item.to, workspace.slug),
          secondary: item.description,
          keywords: item.keywords,
          ...inWorkspace,
        },
        ...(item.views ?? []).map((view) => {
          const search = view.search ? `?${new URLSearchParams(view.search)}` : "";
          return {
            id: `nav:${view.to}${search}`,
            label: view.label,
            icon: item.icon,
            href: navHref(view.to, workspace.slug, view.search),
            secondary: view.description,
            keywords: view.keywords,
            ...inWorkspace,
          };
        }),
      ];
    });
    const items: NavRow[] = [
      ...pages,
      {
        id: "nav:/workspaces",
        label: "All workspaces",
        icon: FolderIcon,
        href: "/workspaces",
        keywords: ["workspaces", "list", "switch"],
      },
      ...visibleSettingsItems(me).map((item) => ({
        id: `nav:${item.to}`,
        label: item.label,
        icon: item.icon,
        href: item.to,
        secondary: item.description,
        meta: "Account settings",
        recentDetail: "Account settings",
        keywords: ["settings", "account", ...(item.keywords ?? [])],
      })),
    ];
    return rankByMatch(items, query, (item) => ({ label: item.label, keywords: item.keywords }));
  },
};
