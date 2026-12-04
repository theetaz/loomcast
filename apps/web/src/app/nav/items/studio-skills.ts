import { PuzzleIcon } from "lucide-react";
import type { NavItem } from "../registry";

/**
 * Skills of the open workspace. Until the catalogue is built it opens the report of the skills
 * and tools this workspace's videos were made with, which becomes the catalogue's "Used here".
 */
export const item: NavItem = {
  id: "studio-skills",
  label: "Skills",
  description:
    "The skills and tools this workspace's videos were made with, as their producers report them.",
  icon: PuzzleIcon,
  to: "/w/$workspace/skills",
  order: 20,
  section: "studio",
  keywords: ["skills & tools", "recipes", "made with", "used here"],
};
