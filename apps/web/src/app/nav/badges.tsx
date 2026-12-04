import { SidebarMenuBadge } from "@loomcast/ui/components/sidebar";
import { useQuery } from "@tanstack/react-query";
import {
  APPROVALS_PAGE_SIZE_DEFAULT,
  approvalsPageQueryOptions,
  useApprovalsLive,
} from "@/features/approvals/queries";
import type { NavBadgeProps } from "./registry";

/**
 * Videos of the workspace waiting in review, next to Review: the To review tab's count. It reads
 * the Review page's first page (sharing its cache) and follows decisions taken anywhere.
 */
export function ReviewCount({ workspaceId }: NavBadgeProps) {
  useApprovalsLive();
  const { data } = useQuery(approvalsPageQueryOptions(workspaceId, 1, APPROVALS_PAGE_SIZE_DEFAULT));
  const count = data?.total ?? 0;
  if (!count) return null;
  return (
    <SidebarMenuBadge>
      <span className="sr-only">, </span>
      {count}
      <span className="sr-only"> waiting for review</span>
    </SidebarMenuBadge>
  );
}
