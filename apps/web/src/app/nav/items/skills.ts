import { PuzzleIcon } from "lucide-react";
import type { NavItem } from "../registry";

/** The skill registry, the same in every workspace. */
export const item: NavItem = {
  id: "skills",
  label: "Agent skills",
  description: "The instructions agents follow to make videos, with their versions.",
  icon: PuzzleIcon,
  to: "/skills",
  order: 10,
  section: "app",
  keywords: ["skills", "registry", "recipes", "catalogue"],
};
