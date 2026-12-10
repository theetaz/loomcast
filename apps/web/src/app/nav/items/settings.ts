import { SettingsIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "settings",
  label: "Account settings",
  description: "Devices, access tokens, members, clocks and the scheduler, for every workspace.",
  icon: SettingsIcon,
  to: "/settings",
  order: 20,
  section: "app",
  keywords: [
    "settings",
    "devices",
    "tokens",
    "members",
    "clocks",
    "scheduler",
    "storage",
    "archive",
  ],
};
