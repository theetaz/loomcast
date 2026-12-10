import { HardDriveIcon } from "lucide-react";
import type { SettingsNavItem } from "../registry";

/** Only the owner manages storage: every `/api/drive` and `/api/archive` route is owner-only. */
export const item: SettingsNavItem = {
  id: "storage",
  label: "Storage & archive",
  description: "Move old videos to Google Drive and free server space",
  icon: HardDriveIcon,
  to: "/settings/storage",
  order: 60,
  keywords: ["storage", "archive", "google drive", "backup", "disk", "space"],
  visible: (me) => me.role === "owner",
};
