import { useLocation, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useMe } from "@/features/auth/queries";
import { SettingsTabs } from "@/features/settings-nav/SettingsTabs";
import { useWorkspaceParam } from "@/features/workspace/current";

const SECTIONS = [
  { id: "general", label: "General", to: "/w/$workspace/settings", suffix: "/settings" },
  {
    id: "channels",
    label: "Channels",
    to: "/w/$workspace/settings/channels",
    suffix: "/settings/channels",
  },
  {
    id: "api-clients",
    label: "API clients",
    to: "/w/$workspace/settings/api-clients",
    suffix: "/settings/api-clients",
    // Every `/api/api-clients` route is owner-only.
    ownerOnly: true,
  },
] as const;

/** General, Channels and API clients of the open workspace, above the open section. */
export function WorkspaceSettingsTabs({ children }: { children: ReactNode }) {
  const me = useMe();
  const workspace = useWorkspaceParam();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname.replace(/\/$/, "") });
  const sections = SECTIONS.filter((section) => !("ownerOnly" in section) || me.role === "owner");
  // A section hidden from this user still renders its page (which explains why), with no tab active.
  const active =
    SECTIONS.find((section) => section.id !== "general" && pathname.endsWith(section.suffix))?.id ??
    "general";

  return (
    <SettingsTabs
      label="Workspace settings sections"
      tabs={sections.map((section) => ({ value: section.id, label: section.label }))}
      value={active}
      onValueChange={(id) => {
        const section = SECTIONS.find((entry) => entry.id === id);
        if (section) void navigate({ to: section.to, params: { workspace } });
      }}
    >
      {children}
    </SettingsTabs>
  );
}
