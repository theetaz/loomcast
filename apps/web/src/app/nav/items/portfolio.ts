import { LayoutDashboardIcon } from "lucide-react";
import type { NavItem } from "../registry";

/** The dashboard of every workspace: the first item of the sidebar's "All workspaces" mode. */
export const item: NavItem = {
  id: "portfolio",
  label: "Overview",
  icon: LayoutDashboardIcon,
  to: "/workspaces",
  exact: true,
  order: 0,
  section: "portfolio",
};
