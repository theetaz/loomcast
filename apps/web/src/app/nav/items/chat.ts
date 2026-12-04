import { MessagesSquareIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "chat",
  label: "Ideas chat",
  description: "Brainstorm with the studio agent: find ideas, research a topic, draft a script.",
  icon: MessagesSquareIcon,
  to: "/w/$workspace/chat",
  order: 0,
  section: "plan",
  keywords: ["chat", "brainstorm", "conversation", "agent", "producer", "ask"],
};
