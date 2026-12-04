import { WrenchIcon } from "lucide-react";
import type { NavItem } from "../registry";

/** Every tool production uses, with its commands. Planned: shown with a Soon badge until built. */
export const item: NavItem = {
  id: "tools",
  label: "Tools",
  description: "Every tool production uses, with its commands and what each does.",
  icon: WrenchIcon,
  order: 30,
  section: "studio",
  keywords: ["cm", "content machine", "commands", "cli", "ffmpeg", "whisper"],
};
