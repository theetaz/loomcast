import type { ProgressChangesRequested } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { MessageSquareWarningIcon } from "lucide-react";
import { RelativeTime } from "@/components/RelativeTime";

/**
 * A reviewer sent the item back to the script after its producer's last report: the amber line on
 * its production card, with the note (two lines; all of it on hover).
 */
export function ChangesRequestedLine({
  request,
  showTime = false,
  className,
}: {
  request: ProgressChangesRequested;
  /** Say when, for a card with room for it. */
  showTime?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5 text-small", className)}>
      <p className="flex items-center gap-1.5 font-medium text-warning">
        <MessageSquareWarningIcon aria-hidden="true" className="size-3.5 shrink-0" />
        Changes requested
        {showTime ? (
          <span className="font-normal text-muted-foreground">
            · <RelativeTime value={request.requestedAt} format="relative" />
          </span>
        ) : null}
      </p>
      {request.comment ? (
        <p
          title={request.comment}
          className="line-clamp-2 whitespace-pre-wrap break-words text-text-2"
        >
          {request.comment}
        </p>
      ) : null}
    </div>
  );
}
