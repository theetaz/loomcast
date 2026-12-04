import { ClapperboardIcon } from "lucide-react";
import type { NavItem } from "../registry";

/** Videos: the library. Its Production and Skills & tools tabs have rows of their own in Studio. */
export const item: NavItem = {
  id: "library",
  label: "Videos",
  description: "Every video and post, from first idea to published, and how each is being made.",
  icon: ClapperboardIcon,
  to: "/w/$workspace/library",
  order: 0,
  section: "publish",
  keywords: ["library", "content", "posts", "reels", "ideas", "board", "grid"],
};
