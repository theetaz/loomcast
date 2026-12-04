import type { Workspace } from "@loomcast/contracts";
import {
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@loomcast/ui/components/sidebar";
import { Link, useMatchRoute } from "@tanstack/react-router";
import {
  isWorkspacePath,
  type NavItem,
  type NavPath,
  type NavSection,
  navItems,
  navSection,
  type WorkspaceNavPath,
} from "./registry";
import { RowTooltip } from "./row-tooltip";

function NavLinkItem({
  item,
  to,
  workspace,
}: {
  item: NavItem;
  to: NavPath;
  workspace: Pick<Workspace, "id" | "slug"> | null;
}) {
  const matchRoute = useMatchRoute();
  const { isMobile, setOpenMobile } = useSidebar();
  const fuzzy = !item.exact;
  const inWorkspace = isWorkspacePath(to) && workspace !== null;
  const isOpen = Boolean(
    inWorkspace
      ? matchRoute({ to, params: { workspace: workspace.slug }, fuzzy })
      : matchRoute({ to: to as Exclude<NavPath, WorkspaceNavPath>, fuzzy }),
  );
  // Another page of the same item, such as another tab of its page.
  const isOnTab =
    !isOpen &&
    workspace !== null &&
    (item.activeOn ?? []).some((path) =>
      Boolean(matchRoute({ to: path, params: { workspace: workspace.slug }, fuzzy: true })),
    );
  const Icon = item.icon;
  const Badge = item.badge;
  const close = () => isMobile && setOpenMobile(false);
  // The link marks itself `aria-current="page"` on its own page; on another tab of it, the row is
  // still the current place.
  const linkProps = {
    onClick: close,
    activeOptions: { exact: Boolean(item.exact), includeSearch: false },
    ...(isOnTab ? { "aria-current": "true" as const } : {}),
  };
  const content = (
    <>
      <Icon aria-hidden="true" />
      <span>{item.label}</span>
    </>
  );

  return (
    <SidebarMenuItem data-nav-item={item.id}>
      <RowTooltip description={item.description}>
        <SidebarMenuButton asChild isActive={isOpen || isOnTab} className="max-md:min-h-11">
          {inWorkspace ? (
            <Link to={to} params={{ workspace: workspace.slug }} {...linkProps}>
              {content}
            </Link>
          ) : (
            <Link to={to as Exclude<NavPath, WorkspaceNavPath>} {...linkProps}>
              {content}
            </Link>
          )}
        </SidebarMenuButton>
      </RowTooltip>
      {Badge && workspace ? <Badge workspaceId={workspace.id} /> : null}
    </SidebarMenuItem>
  );
}

/** A planned screen: shown so the shape of the product is visible, but not reachable yet. */
function SoonItem({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <SidebarMenuItem data-nav-item={item.id}>
      <SidebarMenuButton disabled className="disabled:opacity-60">
        <Icon aria-hidden="true" />
        <span>{item.label}</span>
      </SidebarMenuButton>
      <SidebarMenuBadge className="text-2xs">Soon</SidebarMenuBadge>
    </SidebarMenuItem>
  );
}

/**
 * The sidebar items of one section, from the nav registry. Items inside a workspace open in
 * `workspace`; without one they are left out.
 */
export function NavMenu({
  section,
  workspace = null,
  items = navItems,
  label,
}: {
  section: NavSection;
  workspace?: Pick<Workspace, "id" | "slug"> | null;
  /** Defaults to the registry; tests pass their own. */
  items?: readonly NavItem[];
  label?: string;
}) {
  const shown = navSection(items, section).filter(
    (item) =>
      (!item.to || !isWorkspacePath(item.to) || workspace !== null) &&
      !(item.outsideWorkspaceOnly && workspace !== null),
  );
  if (shown.length === 0) return null;
  return (
    <SidebarMenu aria-label={label}>
      {shown.map((item) =>
        item.to ? (
          <NavLinkItem key={item.id} item={item} to={item.to} workspace={workspace} />
        ) : (
          <SoonItem key={item.id} item={item} />
        ),
      )}
    </SidebarMenu>
  );
}
