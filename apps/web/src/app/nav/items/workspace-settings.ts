import { SlidersHorizontalIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "workspace-settings",
  label: "Workspace settings",
  description: "This workspace's name, time zone, channels and API clients.",
  icon: SlidersHorizontalIcon,
  to: "/w/$workspace/settings",
  order: 0,
  section: "workspace",
  keywords: ["settings", "name", "time zone", "icon", "archive", "channels", "api clients"],
};
