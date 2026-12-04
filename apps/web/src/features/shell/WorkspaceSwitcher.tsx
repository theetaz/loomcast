import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@loomcast/ui/components/sidebar";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckIcon, ChevronsUpDownIcon, FolderIcon, LayersIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { channelsQueryOptions } from "@/features/channels/queries";
import type { ShellScope } from "@/features/workspace/current";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";
import { NewWorkspaceDialog } from "@/features/workspaces/NewWorkspaceDialog";
import { workspacesQueryOptions } from "@/features/workspaces/queries";

function count(value: number, one: string, many: string) {
  return `${value} ${value === 1 ? one : many}`;
}

/** The workspace's channel count under its name. Shares the sidebar's channel list cache. */
function ChannelCount({ workspaceId }: { workspaceId: string }) {
  const query = useQuery(channelsQueryOptions(workspaceId));
  if (!query.data) return <Skeleton aria-hidden="true" className="h-3 w-16" />;
  const total = query.data.items.length;
  return <>{total === 0 ? "No channels yet" : count(total, "channel", "channels")}</>;
}

/** The neutral tile that stands for every workspace at once. */
function AllWorkspacesTile({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-logo bg-accent text-muted-foreground",
        className,
      )}
    >
      <LayersIcon aria-hidden="true" />
    </span>
  );
}

/**
 * The sidebar header: what the app works in (one workspace with its logo, or all of them) and a
 * menu to see every workspace at once, switch to an active one or create one. One logo per row,
 * never a stack. The menu opens like every other dropdown, keyboard included; picking a workspace
 * opens its overview, and "All workspaces" the dashboard of them all.
 */
export function WorkspaceSwitcher({ scope }: { scope: ShellScope }) {
  const all = scope.kind === "all";
  const workspace = scope.kind === "workspace" ? scope.workspace : null;
  const { isMobile, setOpenMobile } = useSidebar();
  const [creating, setCreating] = useState(false);
  const list = useQuery(workspacesQueryOptions());
  const active = (list.data ?? []).filter((entry) => entry.status === "active");
  const close = () => isMobile && setOpenMobile(false);

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="gap-2.5 px-1.5"
              aria-label={
                all
                  ? "All workspaces. Switch workspace"
                  : workspace
                    ? `Workspace: ${workspace.name}. Switch workspace`
                    : "Choose a workspace"
              }
            >
              {all ? (
                <AllWorkspacesTile className="size-8" />
              ) : workspace ? (
                <WorkspaceAvatar workspace={workspace} className="size-8 text-sm" />
              ) : (
                <span className="flex size-8 shrink-0 items-center justify-center rounded-logo bg-accent text-muted-foreground">
                  <FolderIcon aria-hidden="true" />
                </span>
              )}
              <span className="grid min-w-0 flex-1 gap-0.5 leading-snug">
                <span className="truncate font-medium text-base text-foreground">
                  {all
                    ? "All workspaces"
                    : (workspace?.name ?? (list.isPending ? "" : "No workspace"))}
                </span>
                <span className="flex h-4 items-center truncate text-muted-foreground text-xs">
                  {!all && workspace ? (
                    <ChannelCount workspaceId={workspace.id} />
                  ) : list.isSuccess ? (
                    count(active.length, "workspace", "workspaces")
                  ) : null}
                </span>
              </span>
              <ChevronsUpDownIcon aria-hidden="true" className="text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-(--radix-dropdown-menu-trigger-width) min-w-64"
          >
            <DropdownMenuItem asChild>
              <Link to="/workspaces" onClick={close}>
                <AllWorkspacesTile className="size-6" />
                <span className="min-w-0 flex-1 truncate">All workspaces</span>
                {all ? (
                  <>
                    <CheckIcon aria-hidden="true" className="ml-auto text-foreground!" />
                    <span className="sr-only">, open</span>
                  </>
                ) : null}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
            {active.length === 0 ? (
              <DropdownMenuItem disabled>
                {list.isPending ? "Loading workspaces…" : "No active workspaces"}
              </DropdownMenuItem>
            ) : (
              <ScrollArea viewportClassName="max-h-72">
                <DropdownMenuGroup aria-label="Active workspaces">
                  {active.map((entry) => {
                    const current = entry.id === workspace?.id;
                    return (
                      <DropdownMenuItem key={entry.id} asChild>
                        <Link to="/w/$workspace" params={{ workspace: entry.slug }} onClick={close}>
                          <WorkspaceAvatar workspace={entry} className="size-6" />
                          <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                          {current ? (
                            <>
                              <CheckIcon aria-hidden="true" className="ml-auto text-foreground!" />
                              <span className="sr-only">, open</span>
                            </>
                          ) : null}
                        </Link>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
              </ScrollArea>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setCreating(true)}>
              <span className="flex size-6 items-center justify-center">
                <PlusIcon aria-hidden="true" />
              </span>
              New workspace…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <NewWorkspaceDialog
          open={creating}
          onOpenChange={(open) => {
            setCreating(open);
            if (!open) close();
          }}
        />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
