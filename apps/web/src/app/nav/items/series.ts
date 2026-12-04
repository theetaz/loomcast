import { ListVideoIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "series",
  label: "Series",
  description: "Recurring shows: each has a format, a voice and a publishing rhythm.",
  icon: ListVideoIcon,
  to: "/w/$workspace/series",
  order: 30,
  section: "plan",
  keywords: ["formats", "cadence", "shows", "voice"],
};
