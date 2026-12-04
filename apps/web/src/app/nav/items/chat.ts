import { MessagesSquareIcon } from "lucide-react";
import type { NavItem } from "../registry";

/** Chat with the studio agent, once "Ideas chat": one of the ways to drive production. */
export const item: NavItem = {
  id: "chat",
  label: "Chat",
  description:
    "Ask the studio agent to analyse a video, research a topic, draft a script or work on a project.",
  icon: MessagesSquareIcon,
  to: "/w/$workspace/chat",
  order: 10,
  section: "studio",
  keywords: ["ideas", "ideas chat", "brainstorm", "conversation", "agent", "producer", "ask"],
};
