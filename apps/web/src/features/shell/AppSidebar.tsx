import type { Workspace } from "@loomcast/contracts";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarSeparator,
  useSidebar,
} from "@loomcast/ui/components/sidebar";
import { ChannelsSection } from "@/app/nav/channels-section";
import { NavMenu } from "@/app/nav/NavMenu";
import type { NavSection } from "@/app/nav/registry";
import { WorkspacesSection } from "@/app/nav/workspaces-section";
import { useShellScope } from "@/features/workspace/current";
import { SearchButton } from "./SearchButton";
import { SystemStatus } from "./SystemStatus";
import { UserMenu } from "./UserMenu";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

/**
 * The sidebar, organised by scope. In a workspace: the switcher and search, the Overview, the work
 * in three groups named after it (Publish: the library, review, calendar and analytics, with the
 * channels right under them, since each channel opens the calendar; Studio: projects, chat,
 * skills and tools; Plan: knowledge, competitors and series), then the workspace's settings. On
 * "All workspaces": the portfolio's Overview and every active workspace with its health. Below a
 * line at the foot, the pages that are the same everywhere (Guide, Agent skills, Account
 * settings), which keep the scope the app was last used in; then the quiet system status and the account. On wide screens
 * it sits beside the main sheet; below `md` it opens as a sheet and search moves to the top bar.
 * Its items come from the nav registry (`src/app/nav/items`); each list is named for assistive
 * technology after its group.
 */
/** A headed group of workspace pages; its list is named by the heading. */
function NavGroup({
  heading,
  section,
  workspace,
}: {
  heading: string;
  section: NavSection;
  workspace: Pick<Workspace, "id" | "slug">;
}) {
  return (
    <SidebarGroup className="pt-3">
      <SidebarGroupLabel>{heading}</SidebarGroupLabel>
      <NavMenu section={section} workspace={workspace} label={heading} />
    </SidebarGroup>
  );
}

export function AppSidebar() {
  const scope = useShellScope();
  const workspace = scope.kind === "workspace" ? scope.workspace : null;
  const { isMobile } = useSidebar();

  return (
    <Sidebar variant="inset">
      {/* One landmark for the whole sidebar, on desktop and in the mobile sheet. */}
      <nav
        aria-label={scope.kind === "all" ? "All workspaces" : "Workspace"}
        className="flex min-h-0 flex-1 flex-col"
      >
        <SidebarHeader className="gap-3">
          <WorkspaceSwitcher scope={scope} />
          {isMobile ? null : <SearchButton />}
        </SidebarHeader>

        <SidebarContent>
          {scope.kind === "all" ? (
            <>
              <SidebarGroup>
                <NavMenu section="portfolio" label="Overview" />
              </SidebarGroup>
              <WorkspacesSection />
            </>
          ) : workspace ? (
            <>
              <SidebarGroup>
                <NavMenu section="home" workspace={workspace} label="Overview" />
              </SidebarGroup>
              <NavGroup heading="Publish" section="publish" workspace={workspace} />
              <ChannelsSection key={workspace.id} workspace={workspace} />
              <NavGroup heading="Studio" section="studio" workspace={workspace} />
              <NavGroup heading="Plan" section="plan" workspace={workspace} />
              <SidebarGroup className="pt-3">
                <NavMenu section="workspace" workspace={workspace} label="Workspace settings" />
              </SidebarGroup>
            </>
          ) : null}
          {/* Free space on tall screens; the line keeps the two blocks apart on short ones. */}
          <SidebarGroup className="mt-auto pt-3">
            <SidebarSeparator className="mb-2" />
            <NavMenu section="app" workspace={workspace} label="General" />
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="gap-2">
          <SystemStatus workspace={workspace} />
          <UserMenu />
        </SidebarFooter>
      </nav>
    </Sidebar>
  );
}
