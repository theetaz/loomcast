import { CalendarDaysIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "calendar",
  label: "Calendar",
  description: "What posts when on each channel, and the open slots.",
  icon: CalendarDaysIcon,
  to: "/w/$workspace/calendar",
  order: 20,
  section: "publish",
  keywords: ["schedule", "slots", "posts", "planner"],
};
