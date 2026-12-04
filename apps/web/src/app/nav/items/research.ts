import { TelescopeIcon } from "lucide-react";
import type { NavItem } from "../registry";

/**
 * Research: the measured store of pages worth learning from, where Competitors was. Its old
 * address redirects here, and the palette still finds it by the old words.
 */
export const item: NavItem = {
  id: "research",
  label: "Research",
  description: "Pages worth learning from: what they post, when, and which posts break out.",
  icon: TelescopeIcon,
  to: "/w/$workspace/research",
  order: 20,
  section: "plan",
  keywords: [
    "competitors",
    "rivals",
    "scan",
    "pages",
    "creators",
    "profiles",
    "patterns",
    "hooks",
    "landscape",
    "similar",
  ],
};
