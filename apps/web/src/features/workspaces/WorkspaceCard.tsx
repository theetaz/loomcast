import { toLocalDateTime, type Workspace } from "@loomcast/contracts";
import { Badge } from "@loomcast/ui/components/badge";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { RelativeTime } from "@/components/RelativeTime";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";
import { activityStatus, type WorkspaceActivity } from "./activity";

const DAY_MS = 86_400_000;

/** "Today 07:00", "Tomorrow 13:00", else "Tue 1 Dec, 07:00", in the workspace's zone. */
export function formatWhen(iso: string, zone: string, now: number = Date.now()): string {
  try {
    const at = toLocalDateTime(iso, zone);
    const today = toLocalDateTime(new Date(now), zone).date;
    const tomorrow = toLocalDateTime(new Date(now + DAY_MS), zone).date;
    if (at.date === today) return `Today ${at.time}`;
    if (at.date === tomorrow) return `Tomorrow ${at.time}`;
    const day = new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: zone,
    }).format(Date.parse(iso));
    return `${day}, ${at.time}`;
  } catch {
    return "";
  }
}

/**
 * A workspace as a row: icon and name with its description, the next post, where it stands and
 * when it last changed. Below `md` only the name and status stay.
 */
export function WorkspaceCard({
  workspace,
  activity,
  now,
}: {
  workspace: Workspace;
  /** Undefined while the calendar and approvals load. */
  activity: WorkspaceActivity | undefined;
  now: number;
}) {
  const archived = workspace.status === "archived";
  const status = activity ? activityStatus(activity) : null;
  return (
    <Link
      to="/w/$workspace"
      params={{ workspace: workspace.slug }}
      className={cn(
        "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 px-(--card-pad) py-3.5 outline-none transition-colors",
        "hover:bg-secondary focus-visible:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        "md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,9rem)_auto]",
      )}
    >
      <span className="flex min-w-0 items-center gap-3">
        <WorkspaceAvatar workspace={workspace} className="size-9 rounded-md text-sm" />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-foreground">{workspace.name}</span>
            <span className="truncate font-mono text-muted-foreground text-xs max-sm:hidden">
              {workspace.slug}
            </span>
            {archived ? <Badge variant="secondary">Archived</Badge> : null}
          </span>
          <span
            className={cn(
              "truncate text-sm",
              workspace.description ? "text-text-2" : "text-muted-foreground",
            )}
          >
            {workspace.description ?? "No description yet."}
          </span>
        </span>
      </span>

      <span className="hidden min-w-0 flex-col text-sm md:flex">
        {activity === undefined ? (
          <Skeleton aria-hidden="true" className="h-3.5 w-32" />
        ) : activity.next ? (
          <>
            <span className="text-foreground tnum">
              <span className="sr-only">Next post </span>
              {formatWhen(activity.next.scheduledAt, workspace.timeZone, now)}
            </span>
            <span className="truncate text-muted-foreground text-xs">
              {activity.next.item.title}
            </span>
          </>
        ) : archived ? null : (
          <span className="text-muted-foreground">No post scheduled</span>
        )}
      </span>

      <span className="flex items-center gap-1.5 text-sm text-text-2 md:min-w-0">
        {archived ? null : status ? (
          <>
            <StatusDot tone={status.tone} />
            <span className="truncate">{status.label}</span>
          </>
        ) : (
          <Skeleton aria-hidden="true" className="h-3.5 w-20" />
        )}
      </span>

      <span className="hidden items-center justify-end gap-2 text-muted-foreground text-xs md:flex">
        <span className="whitespace-nowrap">
          Updated <RelativeTime value={workspace.updatedAt} />
        </span>
        <ChevronRightIcon aria-hidden="true" className="size-4 text-text-4" />
      </span>
    </Link>
  );
}

const SKELETON_KEYS = ["a", "b", "c", "d"] as const;

export function WorkspaceCardsSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col rounded-xl bg-card shadow-card">
      <div className="px-(--card-pad) pt-(--card-pad) pb-3">
        <Skeleton className="h-5 w-40" />
      </div>
      {SKELETON_KEYS.map((key) => (
        <div
          key={key}
          className="flex items-center gap-3 border-divider border-t px-(--card-pad) py-3.5"
        >
          <Skeleton className="size-9 rounded-md" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-64 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}
