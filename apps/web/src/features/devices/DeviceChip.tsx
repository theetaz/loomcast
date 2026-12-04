import type { StudioRunDevice } from "@loomcast/contracts";
import { Tooltip, TooltipContent, TooltipTrigger } from "@loomcast/ui/components/tooltip";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { LaptopIcon } from "lucide-react";
import { devicesCapacityQueryOptions, deviceVersions } from "./queries";

/**
 * The studio Mac that took a run: a small chip with a laptop and the Mac's name. Its tooltip
 * gives the agent and `cm` versions the Mac reports, and says when it is offline.
 */
export function DeviceChip({ device, className }: { device: StudioRunDevice; className?: string }) {
  const capacity = useQuery(devicesCapacityQueryOptions());
  const known = capacity.data?.devices.find((entry) => entry.id === device.id);
  const online = known?.online ?? device.online;
  const tip = [`${device.name}${online ? "" : " (offline)"}`, known ? deviceVersions(known) : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A button, so the tooltip's versions are one Tab away for the keyboard too. */}
        <button
          type="button"
          data-slot="device-chip"
          data-online={online ? "" : undefined}
          className={cn(
            "inline-flex h-5 max-w-40 shrink-0 cursor-default items-center gap-1 rounded-sm bg-secondary px-1.5 text-2xs text-text-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
            !online && "text-muted-foreground",
            className,
          )}
        >
          <LaptopIcon aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{device.name}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}
