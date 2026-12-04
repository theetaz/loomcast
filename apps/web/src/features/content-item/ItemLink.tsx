import {
  type AnyRouter,
  Link,
  type LinkComponentProps,
  type NavigateOptions,
  useRouter,
} from "@tanstack/react-router";
import { useCallback } from "react";
import { type Origin, originParam } from "@/app/nav/origin";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";
import type { ItemSearch } from "./search";

// The one place that names the video page's route: every link to a video records where it was
// opened from, so the page's trail and back link lead there (`app/nav/origin.ts`).
const ITEM_ROUTE = "/w/$workspace/content/$itemId";

interface ItemAddress {
  itemId: string;
  /** Where the link is: names the crumbs and the back link on the video page. */
  from: Origin;
  /** More of the video page's address: a tab, a version, a scene. `from` is set from `from`. */
  search?: Partial<Omit<ItemSearch, "from">>;
  /** The item's workspace (slug or id); defaults to the open one. */
  workspace?: string;
  /**
   * Keep the current page's `originHref` instead of recording this page's address: for links
   * between videos (the review stepper) that should still lead back to the list they came from.
   */
  keepOrigin?: boolean;
}

function itemOptions(
  router: AnyRouter,
  workspace: string,
  { itemId, from, search, keepOrigin }: Omit<ItemAddress, "workspace">,
) {
  return {
    to: ITEM_ROUTE,
    params: { workspace, itemId },
    search: { ...search, from: originParam(from) },
    // Read when the location is built (on click too), so it is the address as the user left it.
    state: keepOrigin ? (true as const) : () => ({ originHref: router.latestLocation.href }),
  } satisfies NavigateOptions;
}

function useWorkspaceOf(workspace: string | undefined): string {
  const open = useOptionalWorkspaceParam();
  const found = workspace ?? open;
  if (found === null) throw new Error("ItemLink needs a workspace outside /w/$workspace");
  return found;
}

export type ItemLinkProps = ItemAddress &
  Omit<LinkComponentProps<"a">, "to" | "from" | "params" | "search" | "state" | "href">;

/** A link to a video's page that records where it was opened from. */
export function ItemLink({ itemId, from, search, workspace, keepOrigin, ...props }: ItemLinkProps) {
  const router = useRouter();
  const target = useWorkspaceOf(workspace);
  return <Link {...props} {...itemOptions(router, target, { itemId, from, search, keepOrigin })} />;
}

/** The same for `navigate(...)`: the options to open a video's page from here. */
export function useItemLinkOptions(): (
  itemId: string,
  from: Origin,
  search?: ItemAddress["search"],
  options?: Pick<ItemAddress, "workspace" | "keepOrigin">,
) => NavigateOptions {
  const router = useRouter();
  const open = useOptionalWorkspaceParam();
  return useCallback(
    (itemId, from, search, options = {}) => {
      const workspace = options.workspace ?? open;
      if (workspace === null) throw new Error("useItemLinkOptions needs a workspace");
      return itemOptions(router, workspace, {
        itemId,
        from,
        search,
        keepOrigin: options.keepOrigin,
      });
    },
    [open, router],
  );
}
