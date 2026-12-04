import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  useSidebar,
} from "@loomcast/ui/components/sidebar";
import { ChannelsSection } from "@/app/nav/channels-section";
import { NavMenu } from "@/app/nav/NavMenu";
import { WorkspacesSection } from "@/app/nav/workspaces-section";
import { useShellScope } from "@/features/workspace/current";
import { SearchButton } from "./SearchButton";
import { SystemStatus } from "./SystemStatus";
import { UserMenu } from "./UserMenu";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

/**
 * The sidebar, organised by scope. In a workspace: the switcher and search, the workspace's pages,
 * its studio tools and its channels. On "All workspaces": the portfolio's pages and every active
 * workspace with its health. Then the app-wide pages, the quiet system status and the account.
 * The app-wide pages (Account settings, the guide) keep the scope the app was last used in. On
 * wide screens it sits beside the main sheet; below `md` it opens as a sheet and search moves to
 * the top bar. Its items come from the nav registry (`src/app/nav/items`).
 */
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
                <NavMenu section="portfolio" label="Pages" />
              </SidebarGroup>
              <WorkspacesSection />
            </>
          ) : workspace ? (
            <>
              <SidebarGroup>
                <NavMenu section="main" workspace={workspace} label="Pages" />
              </SidebarGroup>
              <SidebarGroup className="pt-3">
                <SidebarGroupLabel>Studio</SidebarGroupLabel>
                <NavMenu section="studio" workspace={workspace} label="Studio" />
              </SidebarGroup>
              <ChannelsSection key={workspace.id} workspace={workspace} />
            </>
          ) : null}
          <SidebarGroup className="mt-auto pt-3">
            <NavMenu section="footer" workspace={workspace} label="General" />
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
