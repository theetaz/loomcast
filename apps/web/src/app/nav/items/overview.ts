import { LayoutDashboardIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "overview",
  label: "Overview",
  description: "Today's posts, what needs you and how the workspace is doing.",
  icon: LayoutDashboardIcon,
  to: "/w/$workspace",
  exact: true,
  order: 0,
  section: "home",
  keywords: ["home", "dashboard", "today"],
};
