import { ClapperboardIcon } from "lucide-react";
import type { NavItem } from "../registry";

export const item: NavItem = {
  id: "visual-studio",
  label: "Visual Studio",
  icon: ClapperboardIcon,
  to: "/visual-studio",
  order: 40,
  section: "studio",
};
