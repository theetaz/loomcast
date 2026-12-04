import { ChartColumnBigIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "analytics",
  label: "Analytics",
  description: "How published posts performed.",
  icon: ChartColumnBigIcon,
  to: "/w/$workspace/analytics",
  order: 30,
  section: "publish",
  keywords: ["stats", "performance", "views", "insights", "results"],
};
