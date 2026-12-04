import { createFileRoute, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { useMe } from "@/features/auth/queries";
import { type SettingsPath, visibleSettingsItems } from "@/features/settings-nav/registry";
import { SettingsTabs } from "@/features/settings-nav/SettingsTabs";

export const Route = createFileRoute("/_app/settings")({
  staticData: { breadcrumb: "Account settings" },
  component: SettingsLayout,
});

/**
 * Settings that span every workspace. The sections come from the settings-nav registry, filtered to
 * what the user may open.
 */
function SettingsLayout() {
  const me = useMe();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname.replace(/\/$/, "") });
  const items = visibleSettingsItems(me);
  const paths = new Set<string>(items.map((item) => item.to));
  const isSettingsPath = (value: string): value is SettingsPath => paths.has(value);
  // A section hidden from this user still renders its page (which explains why), with no tab active.
  const active = pathname;
  const ownsMembers = items.some((item) => item.id === "members");

  return (
    <>
      <PageHeader
        title="Account settings"
        description={
          ownsMembers
            ? "Studio agents that render your videos, tokens for connecting other tools, the people who can sign in, and the clocks in the top bar. Channels and API clients are in each workspace's settings."
            : "Studio agents that render your videos, tokens for connecting other tools, and the clocks in the top bar. Channels are in each workspace's settings."
        }
      />
      <SettingsTabs
        label="Settings sections"
        tabs={items.map((item) => ({ value: item.to, label: item.label }))}
        value={active}
        onValueChange={(value) => {
          if (isSettingsPath(value)) void navigate({ to: value });
        }}
      >
        <Outlet />
      </SettingsTabs>
    </>
  );
}
