import { WrenchIcon } from "lucide-react";
import type { NavItem } from "../registry";

/**
 * The tools catalogue across every workspace, below the line on "All workspaces". Inside a
 * workspace its own copy is Studio > Tools.
 */
export const item: NavItem = {
  id: "all-tools",
  label: "Tools",
  description: "Every tool production uses, with its commands and what each does.",
  icon: WrenchIcon,
  to: "/tools",
  outsideWorkspaceOnly: true,
  order: 15,
  section: "app",
  keywords: ["cm", "content machine", "commands", "cli", "ffmpeg", "whisper"],
};
