import { GlobeIcon } from "lucide-react";
import type { SettingsNavItem } from "../registry";

export const item: SettingsNavItem = {
  id: "clocks",
  label: "Clocks",
  description: "Time zones shown in the top bar",
  icon: GlobeIcon,
  to: "/settings/clocks",
  order: 40,
  keywords: ["time zone", "world clock", "timezone", "local time", "map"],
};
