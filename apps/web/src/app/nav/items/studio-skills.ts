import { PuzzleIcon } from "lucide-react";
import type { NavItem } from "../registry";

/** The skills catalogue of the open workspace, once "Agent skills" and half of "Skills & tools". */
export const item: NavItem = {
  id: "studio-skills",
  label: "Skills",
  description: "What each skill produces, with samples, and the custom skills of this workspace.",
  icon: PuzzleIcon,
  to: "/w/$workspace/studio/skills",
  order: 20,
  section: "studio",
  keywords: [
    "agent skills",
    "registry",
    "recipes",
    "catalogue",
    "samples",
    "custom",
    "skills & tools",
  ],
};
