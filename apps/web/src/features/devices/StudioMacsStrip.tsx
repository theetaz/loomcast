import type { DeviceCapacity, DevicesCapacity } from "@loomcast/contracts";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { devicesCapacityQueryOptions } from "./queries";

/** "tools 1/1": busy over slots of a class, or null when the Mac has no slot of it. */
function classLoad(device: DeviceCapacity, name: "tool" | "producer", word: string) {
  const load = device.classes[name];
  if (!load || load.slots === 0) return null;
  return `${word} ${load.busy}/${load.slots}`;
}

/**
 * One Mac's line: `Mac mini · online · tools 1/1 · sessions 0/1 · running "cm analyze"`. An
 * offline Mac has no slots and runs nothing, so it is its name and "offline".
 */
export function deviceLoadParts(device: DeviceCapacity): string[] {
  if (!device.online) return ["offline"];
  const running = device.running.map((job) => `"${job.label}"`).join(", ");
  return [
    "online",
    classLoad(device, "tool", "tools"),
    classLoad(device, "producer", "sessions"),
    running ? `running ${running}` : null,
  ].filter((part): part is string => part !== null);
}

/** The jobs waiting for any Mac, over every class. */
export function queuedCount(capacity: DevicesCapacity): number {
  return Object.values(capacity.queued).reduce((sum, count) => sum + (count ?? 0), 0);
}

/**
 * The "Studio Macs" strip: one entry per paired Mac with its load and what it runs, then how
 * many jobs wait. One row that wraps; under `sm` each Mac takes its own line. Its height is
 * reserved (`min-h-9`) so the card does not move when the first answer arrives.
 */
export function StudioMacsStrip({ className }: { className?: string }) {
  const capacity = useQuery(devicesCapacityQueryOptions());
  const data = capacity.data;

  return (
    <div
      data-slot="studio-macs"
      className={cn(
        "flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1 py-2 text-small text-muted-foreground tabular-nums",
        className,
      )}
    >
      {data === undefined ? (
        capacity.isError ? (
          <span>Couldn't read the studio Macs' load.</span>
        ) : (
          <Skeleton aria-hidden="true" className="h-4 w-64 max-w-full" />
        )
      ) : data.devices.length === 0 ? (
        <span>
          No studio Mac is paired.{" "}
          <Link
            to="/settings/devices"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Pair one
          </Link>
        </span>
      ) : (
        <>
          <ul
            aria-label="Studio Macs"
            className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 max-sm:w-full"
          >
            {data.devices.map((device) => (
              <li
                key={device.id}
                data-device-id={device.id}
                className="flex min-w-0 items-center gap-1.5 max-sm:basis-full"
              >
                <StatusDot tone={device.online ? "green" : "gray"} className="size-2" />
                <span className="shrink-0 font-medium text-text-2">{device.name}</span>
                <span className="min-w-0 truncate">{`· ${deviceLoadParts(device).join(" · ")}`}</span>
              </li>
            ))}
          </ul>
          <span className="sm:ml-auto">
            {queuedCount(data) > 0 ? `${queuedCount(data)} queued` : "Nothing queued"}
          </span>
        </>
      )}
    </div>
  );
}
