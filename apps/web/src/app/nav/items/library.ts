import { LibraryBigIcon } from "lucide-react";
import type { NavItem } from "../registry";

/** The Library, once "Videos": everything the workspace posts, of every type. */
export const item: NavItem = {
  id: "library",
  label: "Library",
  description:
    "Everything this workspace posts: videos, carousels, photos, stories and text, from idea to published.",
  icon: LibraryBigIcon,
  to: "/w/$workspace/library",
  order: 0,
  section: "publish",
  keywords: [
    "videos",
    "posts",
    "content",
    "reels",
    "carousels",
    "photos",
    "stories",
    "text",
    "ideas",
    "board",
    "grid",
  ],
};
