import { BookOpenIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "guide",
  label: "Guide",
  description: "How to use Loomcast and fix things when they break.",
  icon: BookOpenIcon,
  to: "/guide",
  order: 0,
  section: "app",
  keywords: ["help", "docs", "manual", "how to"],
};
