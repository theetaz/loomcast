import { ClapperboardIcon } from "lucide-react";
import type { NavItem } from "../registry";

/**
 * Projects: production from a base idea to a scheduled post. Until the projects list is built it
 * opens the Production board, which stays the list's Board tab at the same address.
 */
export const item: NavItem = {
  id: "projects",
  label: "Projects",
  description: "Where each video is in the making, step by step, as its producer reports it.",
  icon: ClapperboardIcon,
  to: "/w/$workspace/production",
  order: 0,
  section: "studio",
  keywords: ["studio", "production", "pipeline", "project", "board", "progress", "steps", "making"],
};
