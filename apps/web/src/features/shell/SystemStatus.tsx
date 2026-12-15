import type { Channel, Device, PublisherStatus, Workspace } from "@loomcast/contracts";
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
import { useSidebar } from "@loomcast/ui/components/sidebar";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@loomcast/ui/components/tooltip";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FlaskConicalIcon } from "lucide-react";
import type { ReactNode } from "react";
import { channelsQueryOptions, publisherStatusQueryOptions } from "@/features/channels/queries";
import {
  describeStudio,
  devicesQueryOptions,
  STUDIO_LABELS,
  type StudioSummary,
  summarizeStudio,
} from "@/features/devices/queries";
import { formatAge } from "@/lib/format";
import { useNow } from "@/lib/use-now";

const rowClassName =
  "flex h-(--nav-item-h) w-full min-w-0 items-center gap-2 px-2.5 text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset";

function Row({ children }: { children: ReactNode }) {
  return <li className="not-first:border-sidebar-border not-first:border-t">{children}</li>;
}

function RowSkeleton() {
  return (
    <Row>
      <span className="flex h-(--nav-item-h) items-center px-2.5" aria-hidden="true">
        <Skeleton className="h-3 w-full" />
      </span>
    </Row>
  );
}

/** The most recent time any paired device was seen, for "Offline 2d". */
function lastSeen(devices: readonly Device[]): string | null {
  let latest: string | null = null;
  for (const device of devices) {
    if (device.lastSeenAt && (!latest || device.lastSeenAt > latest)) latest = device.lastSeenAt;
  }
  return latest;
}

const STUDIO_TONES: Record<StudioSummary["state"], StatusTone> = {
  online: "green",
  offline: "amber",
  unpaired: "gray",
};

function studioValue(summary: StudioSummary, seen: string | null, now: number): string {
  if (summary.state === "online") return summary.total > 1 ? `${summary.online} online` : "Online";
  if (summary.state === "unpaired") return "Not paired";
  const age = seen ? formatAge(seen, now) : "";
  return age && age !== "now" ? `Offline ${age}` : "Offline";
}

/** Whether a studio agent is connected. Opens the devices settings, where pairing happens. */
function StudioRow({ onNavigate }: { onNavigate: () => void }) {
  const query = useQuery(devicesQueryOptions());
  const now = useNow();
  if (query.isPending) return <RowSkeleton />;

  const summary = query.isSuccess ? summarizeStudio(query.data) : null;
  const label = summary ? STUDIO_LABELS[summary.state] : "Studio unknown";
  const description = summary
    ? describeStudio(summary)
    : "Couldn't check the studio. The status updates when the connection returns.";
  const value = summary ? studioValue(summary, lastSeen(query.data ?? []), now) : "Unknown";

  return (
    <Row>
      <Tooltip>
        <TooltipTrigger asChild>
          <Link to="/settings/devices" onClick={onNavigate} className={rowClassName}>
            <StatusDot tone={summary ? STUDIO_TONES[summary.state] : "gray"} className="mx-1" />
            <span className="truncate">Studio agent</span>
            <span className="ml-auto shrink-0 text-sidebar-accent-foreground tnum">{value}</span>
            <span className="sr-only">
              . {label}. {description}
            </span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right" align="end">
          {description}
        </TooltipContent>
      </Tooltip>
    </Row>
  );
}

function describePublishing(
  status: PublisherStatus,
  channels?: readonly Channel[],
): {
  value: string;
  description: string;
  tone: StatusTone | null;
} {
  const dryRun = status.mode === "dry-run";
  if (!status.enabled) {
    return {
      value: dryRun ? "Paused · dry run" : "Paused",
      description: "Publishing is paused. Posts that come due wait until it is switched back on.",
      tone: "amber",
    };
  }
  if (dryRun) {
    return {
      value: "Dry run",
      description:
        "The server dry-runs: every channel records the request it would send and nothing is published.",
      tone: null,
    };
  }
  if (channels) {
    if (!channels.length) {
      return { value: "No channels", description: "This workspace has no channels.", tone: "gray" };
    }
    const dryCount = channels.filter((channel) => channel.dryRun).length;
    if (dryCount === channels.length) {
      return {
        value: "Dry run",
        description:
          "All channels in this workspace simulate sends. Scheduled posts still run at their scheduled time.",
        tone: null,
      };
    }
    if (dryCount > 0) {
      return {
        value: "Mixed",
        description: `${dryCount} of ${channels.length} channels simulate sends. The others can publish live.`,
        tone: "amber",
      };
    }
  }
  return { value: "Live", description: "Posts are published to their channels.", tone: "green" };
}

/**
 * The server and workspace publishing switches. Opens the workspace's channel
 * settings, where each channel's dry-run switch lives.
 */
function PublishingRow({
  workspace,
  onNavigate,
}: {
  workspace: Pick<Workspace, "id" | "slug"> | null;
  onNavigate: () => void;
}) {
  const query = useQuery(publisherStatusQueryOptions());
  const checkChannels = !!workspace && !!query.data?.enabled && query.data.mode === "live";
  const channels = useQuery({
    ...channelsQueryOptions(workspace?.id ?? ""),
    enabled: checkChannels,
  });
  if (query.isPending || (checkChannels && channels.isPending)) return <RowSkeleton />;

  // Unknown rather than left out: the row keeps its place, as the studio's does.
  const { value, description, tone } =
    query.isSuccess && (!checkChannels || channels.isSuccess)
      ? describePublishing(query.data, checkChannels ? channels.data?.items : undefined)
      : {
          value: "Unknown",
          description: "Couldn't check publishing. The status updates when the connection returns.",
          tone: "gray" as const,
        };
  const content = (
    <>
      {tone ? (
        <StatusDot tone={tone} className="mx-1" />
      ) : (
        <FlaskConicalIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="truncate">Publishing</span>
      <span className="ml-auto shrink-0 text-sidebar-accent-foreground">{value}</span>
    </>
  );

  if (!workspace) {
    return (
      <Row>
        <span title={description} className={cn(rowClassName, "hover:bg-transparent")}>
          {content}
        </span>
      </Row>
    );
  }

  return (
    <Row>
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            to="/w/$workspace/settings/channels"
            params={{ workspace: workspace.slug }}
            onClick={onNavigate}
            className={rowClassName}
          >
            {content}
            <span className="sr-only">. {description}</span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right" align="end">
          {description}
        </TooltipContent>
      </Tooltip>
    </Row>
  );
}

/**
 * The quiet status area at the foot of the sidebar: whether the studio agent is online and
 * whether the server publishes for real. It replaces banners in the top bar; each row opens the
 * settings that change it.
 */
export function SystemStatus({ workspace }: { workspace: Pick<Workspace, "id" | "slug"> | null }) {
  const { isMobile, setOpenMobile } = useSidebar();
  const close = () => isMobile && setOpenMobile(false);

  return (
    <section
      aria-label="System status"
      className="overflow-hidden rounded-md border border-sidebar-border text-sm"
    >
      <ul>
        <StudioRow onNavigate={close} />
        <PublishingRow workspace={workspace} onNavigate={close} />
      </ul>
    </section>
  );
}
