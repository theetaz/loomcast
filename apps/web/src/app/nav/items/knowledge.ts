import { NotebookTextIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "knowledge",
  label: "Knowledge",
  description: "Notes, references and decisions the studio agent reads when it writes.",
  icon: NotebookTextIcon,
  to: "/w/$workspace/kb",
  order: 10,
  section: "plan",
  keywords: ["kb", "knowledge base", "notes", "references", "decisions", "brainstorms"],
};
