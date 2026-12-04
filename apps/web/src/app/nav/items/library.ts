import { ClapperboardIcon } from "lucide-react";
import type { NavItem } from "../registry";

/** Videos: the library, with Production and Skills & tools as tabs of the same page. */
export const item: NavItem = {
  id: "library",
  label: "Videos",
  description: "Every video and post, from first idea to published, and how each is being made.",
  icon: ClapperboardIcon,
  to: "/w/$workspace/library",
  activeOn: ["/w/$workspace/production", "/w/$workspace/skills"],
  order: 0,
  section: "make",
  keywords: ["library", "content", "posts", "reels", "ideas", "board", "grid"],
  views: [
    {
      id: "production",
      label: "Production",
      description: "Where each video is in the making, step by step, as its producer reports it.",
      to: "/w/$workspace/production",
      keywords: ["progress", "pipeline", "steps", "making", "board"],
    },
    {
      id: "workspace-skills",
      label: "Skills & tools",
      description:
        "The skills and tools this workspace's videos were made with, as their producers report them.",
      to: "/w/$workspace/skills",
      keywords: ["skills", "tools", "recipes", "made with"],
    },
  ],
};
