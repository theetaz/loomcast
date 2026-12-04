import { ClapperboardIcon } from "lucide-react";
import type { NavItem, WorkspaceNavPath } from "../registry";

/**
 * Projects: production from a base idea to a scheduled post. The Production board is its Board
 * tab at its old address, so the row is the current place there too.
 */
export const item: NavItem = {
  id: "projects",
  label: "Projects",
  description:
    "Production from a base idea to a scheduled post: sources, tool runs, outputs, notes and the pipeline.",
  icon: ClapperboardIcon,
  // The projects list is Studio's (workstream D) and joins the route tree with it; the address is
  // fixed by the spec, so the row links there by path.
  to: "/w/$workspace/studio/projects" as WorkspaceNavPath,
  activeOn: ["/w/$workspace/production"],
  order: 0,
  section: "studio",
  keywords: [
    "studio",
    "production",
    "pipeline",
    "project",
    "analyse",
    "analyze",
    "sources",
    "runs",
  ],
  views: [
    {
      id: "board",
      label: "Board",
      description: "Where each video is in the making, step by step, as its producer reports it.",
      to: "/w/$workspace/production",
      keywords: ["production", "progress", "steps", "making"],
    },
  ],
};
