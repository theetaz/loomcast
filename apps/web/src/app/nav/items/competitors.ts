import { TelescopeIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "competitors",
  label: "Competitors",
  description: "Accounts worth learning from, and scans of their most popular videos.",
  icon: TelescopeIcon,
  to: "/w/$workspace/competitors",
  order: 20,
  section: "plan",
  keywords: ["research", "rivals", "scan", "profiles"],
};
