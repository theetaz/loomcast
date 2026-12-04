import type { Workspace } from "@loomcast/contracts";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  useSidebar,
} from "@loomcast/ui/components/sidebar";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { HEALTH, needsAttention } from "@/features/portfolio/health";
import { portfolioQueryOptions } from "@/features/portfolio/queries";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";
import { workspacesQueryOptions } from "@/features/workspaces/queries";
import { useRememberedCount } from "@/lib/remembered-count";

const byName = (a: Workspace, b: Workspace) => a.name.localeCompare(b.name);

/**
 * The sidebar's list of active workspaces in "All workspaces" mode, where a single workspace's
 * channels would otherwise be. Each opens its workspace; one at risk or needing attention carries
 * a red or amber dot, from the portfolio the page also shows.
 */
export function WorkspacesSection() {
  const { isMobile, setOpenMobile } = useSidebar();
  const list = useQuery(workspacesQueryOptions());
  const portfolio = useQuery(portfolioQueryOptions());
  const close = () => isMobile && setOpenMobile(false);
  const active = (list.data ?? []).filter((entry) => entry.status === "active").sort(byName);
  const health = new Map(
    (portfolio.data?.workspaces ?? []).map((entry) => [entry.workspace.id, entry.health]),
  );

  // As many placeholder rows as there were workspaces last time.
  const placeholders = useRememberedCount(
    "sidebar-workspaces",
    list.isSuccess ? active.length : undefined,
    2,
  );

  if (list.isSuccess && active.length === 0) return null;

  return (
    <SidebarGroup className="pt-3">
      <SidebarGroupLabel className="text-muted-foreground">Workspaces</SidebarGroupLabel>
      <SidebarMenu aria-label="Workspaces">
        {list.isPending
          ? Array.from({ length: placeholders }, (_, index) => (
              <SidebarMenuItem key={index} data-skeleton="">
                <SidebarMenuSkeleton showIcon className="max-md:min-h-11" />
              </SidebarMenuItem>
            ))
          : active.map((workspace) => {
              const state = health.get(workspace.id);
              const flagged = state !== undefined && needsAttention(state);
              return (
                <SidebarMenuItem key={workspace.id} data-workspace-id={workspace.id}>
                  <SidebarMenuButton asChild tooltip={workspace.name} className="max-md:min-h-11">
                    <Link to="/w/$workspace" params={{ workspace: workspace.slug }} onClick={close}>
                      <WorkspaceAvatar workspace={workspace} className="size-5 text-2xs" />
                      <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                      {flagged ? (
                        <>
                          <StatusDot tone={HEALTH[state].tone} />
                          <span className="sr-only">, {HEALTH[state].label.toLowerCase()}</span>
                        </>
                      ) : null}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
      </SidebarMenu>
    </SidebarGroup>
  );
}
