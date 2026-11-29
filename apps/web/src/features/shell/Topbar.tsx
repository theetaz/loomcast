import { SidebarTrigger, useSidebar } from "@loomcast/ui/components/sidebar";
import { useShellWorkspace } from "@/features/workspace/current";
import { Breadcrumbs } from "./Breadcrumbs";
import { LocalTime } from "./LocalTime";
import { SearchButton } from "./SearchButton";

/**
 * The bar above every page: the sidebar toggle, the breadcrumbs and the open workspace's local
 * time; on phones, search too. Status lives at the foot of the sidebar, never here.
 */
export function Topbar() {
  const { isMobile } = useSidebar();
  const workspace = useShellWorkspace();

  return (
    <header className="sticky top-0 z-20 flex h-(--topbar-h) shrink-0 items-center gap-2 border-b bg-background px-3 md:rounded-t-xl md:px-4">
      <SidebarTrigger className="-ml-1" />
      <Breadcrumbs />
      <div className="flex shrink-0 items-center gap-2">
        {workspace ? <LocalTime timeZone={workspace.timeZone} /> : null}
        {isMobile ? <SearchButton compact /> : null}
      </div>
    </header>
  );
}
