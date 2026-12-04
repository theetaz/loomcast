import { PuzzleIcon } from "lucide-react";
import type { NavItem } from "../registry";

/**
 * The skills catalogue across every workspace, below the line on "All workspaces". Inside a
 * workspace its own copy is Studio > Skills.
 */
export const item: NavItem = {
  id: "skills",
  label: "Skills",
  description: "What each skill produces, with samples, across every workspace.",
  icon: PuzzleIcon,
  to: "/skills",
  outsideWorkspaceOnly: true,
  order: 10,
  section: "app",
  keywords: ["agent skills", "registry", "recipes", "catalogue", "samples", "custom"],
};
