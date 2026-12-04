import { WrenchIcon } from "lucide-react";
import type { NavItem } from "../registry";

/** Every tool production uses, with its commands: the other half of "Skills & tools". */
export const item: NavItem = {
  id: "tools",
  label: "Tools",
  description: "Every tool production uses, with its commands and what each does.",
  icon: WrenchIcon,
  to: "/w/$workspace/studio/tools",
  order: 30,
  section: "studio",
  keywords: ["cm", "content machine", "commands", "cli", "ffmpeg", "whisper"],
};
