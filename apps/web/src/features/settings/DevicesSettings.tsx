import type { Device } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Card } from "@loomcast/ui/components/card";
import { StatusPill } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { LaptopIcon, PlusIcon, UnplugIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import {
  devicesCapacityQueryOptions,
  devicesQueryOptions,
  useDevicesCapacityLive,
} from "@/features/devices/queries";
import { deviceLoadParts } from "@/features/devices/StudioMacsStrip";
import { formatPlatform } from "./format";
import { PairDeviceDialog } from "./PairDeviceDialog";
import { useRevokeDevice } from "./queries";
import { RevokeDialog } from "./RevokeDialog";
import { Fact, Facts, IconTile, SettingsSection } from "./SettingsSection";

/** Paired studio agents with live status, pairing and revoking. */
export function DevicesSettings() {
  const query = useQuery(devicesQueryOptions());
  useDevicesCapacityLive();
  // The target outlives `open` so the dialog keeps its title while it fades out.
  const [target, setTarget] = useState<Device | null>(null);
  const [confirming, setConfirming] = useState(false);
  const revoke = useRevokeDevice();

  const count = query.isSuccess ? query.data.length : null;

  const confirmRevoke = () => {
    if (!target) return;
    revoke.mutate(target, {
      onSuccess: () => {
        setConfirming(false);
        toast.success("Device revoked", { description: target.name });
      },
    });
  };

  return (
    <>
      <SettingsSection
        title="Studio agents"
        description="The Macs that render your videos. Each keeps a live connection while it is awake."
        count={count}
        busy={query.isPending}
        action={
          <PairDeviceDialog>
            <Button variant="outline">
              <PlusIcon aria-hidden="true" />
              Pair a device
            </Button>
          </PairDeviceDialog>
        }
      >
        {query.isPending ? (
          <DeviceSkeleton />
        ) : query.isError ? (
          <Card className="py-0">
            <ErrorState
              size="compact"
              title="Couldn't load devices"
              error={query.error}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          </Card>
        ) : query.data.length === 0 ? (
          <Card className="py-0">
            <EmptyState
              icon={LaptopIcon}
              title="No studio agent yet"
              description="The studio agent runs on your own Mac and renders the videos. Pair one to start producing."
              action={
                <PairDeviceDialog>
                  <Button>
                    <PlusIcon aria-hidden="true" />
                    Pair a device
                  </Button>
                </PairDeviceDialog>
              }
            />
          </Card>
        ) : (
          <ul
            aria-label="Paired devices"
            className={cn(
              "grid items-start gap-(--grid-gap)",
              // One device takes the full width, so its facts never truncate.
              query.data.length > 1 && "xl:grid-cols-2",
            )}
          >
            {query.data.map((device) => (
              <DeviceCard
                key={device.id}
                device={device}
                onRevoke={() => {
                  revoke.reset();
                  setTarget(device);
                  setConfirming(true);
                }}
              />
            ))}
          </ul>
        )}
      </SettingsSection>

      <RevokeDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Revoke ${target?.name ?? "this device"}?`}
        description="It disconnects now and can't take render jobs until you pair it again."
        confirmLabel="Revoke device"
        pendingLabel="Revoking…"
        pending={revoke.isPending}
        error={revoke.error}
        onConfirm={confirmRevoke}
      />
    </>
  );
}

function DeviceCard({ device, onRevoke }: { device: Device; onRevoke: () => void }) {
  const capacity = useQuery(devicesCapacityQueryOptions());
  const load = capacity.data?.devices.find((entry) => entry.id === device.id);
  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-xl bg-card shadow-card">
      <div className="flex items-center gap-4 p-(--card-pad)">
        <IconTile icon={LaptopIcon} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="truncate text-heading text-foreground">{device.name}</h3>
          <StatusPill kind="device" status={device.online ? "online" : "offline"} />
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Revoke ${device.name}`}
          title="Revoke"
          onClick={onRevoke}
        >
          <UnplugIcon aria-hidden="true" />
        </Button>
      </div>
      <Facts>
        <Fact label="Platform">
          <span title={device.platform}>{formatPlatform(device.platform)}</span>
        </Fact>
        <Fact label="Agent">
          <span className="font-mono font-normal text-mono">{device.agentVersion ?? "—"}</span>
        </Fact>
        <Fact label="Load">
          {/* The same words as the Studio Macs strip, without the status the pill shows. */}
          <span className="tabular-nums">
            {load?.online ? deviceLoadParts(load).slice(1).join(" · ") || "Idle" : "—"}
          </span>
        </Fact>
        <Fact label="Last seen">
          {device.online ? (
            "Now"
          ) : device.lastSeenAt ? (
            <RelativeTime value={device.lastSeenAt} format="relative" />
          ) : (
            "Never"
          )}
        </Fact>
        <Fact label="Paired">
          <RelativeTime
            value={device.createdAt}
            format="relative"
            className="inline-block first-letter:uppercase"
          />
        </Fact>
      </Facts>
    </li>
  );
}

function DeviceSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-(--grid-gap) lg:grid-cols-2">
      <div className="flex flex-col rounded-xl bg-card shadow-card">
        <div className="flex items-center gap-4 p-(--card-pad)">
          <Skeleton className="size-11 rounded-lg" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-1/5" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4 border-divider border-t px-(--card-pad) py-3 sm:grid-cols-4">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      </div>
    </div>
  );
}
