import { SidebarTrigger, useSidebar } from "@loomcast/ui/components/sidebar";
import { useRef } from "react";
import { useShellScope } from "@/features/workspace/current";
import { useElementWidth } from "@/lib/use-element-width";
import { Breadcrumbs } from "./Breadcrumbs";
import { SearchButton } from "./SearchButton";
import { TopbarClocks } from "./TopbarClocks";

/**
 * The bar above every page: the sidebar toggle, the breadcrumbs and the clocks (the open
 * workspace's publishing time, the viewer's local time and any zones they added); on phones,
 * search too. Status lives at the foot of the sidebar, never here.
 */
export function Topbar() {
  const { isMobile } = useSidebar();
  const scope = useShellScope();
  const workspace = scope.kind === "workspace" ? scope.workspace : null;
  const headerRef = useRef<HTMLElement>(null);
  const headerWidth = useElementWidth(headerRef);

  return (
    <header
      ref={headerRef}
      className="sticky top-0 z-20 flex h-(--topbar-h) shrink-0 items-center gap-2 border-b bg-background px-3 md:rounded-t-xl md:px-4"
    >
      <SidebarTrigger className="-ml-1" />
      <Breadcrumbs />
      <div className="flex shrink-0 items-center gap-2">
        <TopbarClocks workspace={workspace} headerWidth={headerWidth} />
        {isMobile ? <SearchButton compact /> : null}
      </div>
    </header>
  );
}
