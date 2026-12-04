import { useSidebar } from "@loomcast/ui/components/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@loomcast/ui/components/tooltip";
import type { ReactElement } from "react";

/**
 * Says what a sidebar row opens, beside it, after a pause on hover or focus. Desktop only: the
 * phone's sheet has no hover. It describes the row and never changes its name.
 */
export function RowTooltip({
  description,
  children,
}: {
  description: string;
  children: ReactElement;
}) {
  const { isMobile } = useSidebar();
  if (isMobile) return children;
  return (
    <Tooltip delayDuration={700}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" align="center">
        {description}
      </TooltipContent>
    </Tooltip>
  );
}
