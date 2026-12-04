import { ClipboardCheckIcon } from "lucide-react";
import { ReviewCount } from "../badges";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "review",
  label: "Review",
  description: "Approve videos or send them back before they post.",
  icon: ClipboardCheckIcon,
  to: "/w/$workspace/review",
  order: 10,
  section: "publish",
  keywords: ["approvals", "approve", "queue", "inbox", "decide"],
  views: [
    {
      id: "missed",
      label: "Missed posts",
      description: "Posts whose time came before their video was approved, to schedule again.",
      to: "/w/$workspace/review",
      search: { tab: "missed" },
      keywords: ["missed", "reschedule", "late", "approvals"],
    },
  ],
  badge: ReviewCount,
};
