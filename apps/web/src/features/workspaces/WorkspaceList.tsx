import type { Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Label } from "@loomcast/ui/components/label";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Switch } from "@loomcast/ui/components/switch";
import { useQuery } from "@tanstack/react-query";
import { ArchiveIcon, FolderIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useId, useMemo } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { approvalsQueryOptions } from "@/features/approvals/queries";
import { calendarQueryKey, calendarQueryOptions } from "@/features/calendar/queries";
import { useNow } from "@/lib/use-now";
import { ACTIVITY_DAYS, activityByWorkspace, activityOf, type WorkspaceActivity } from "./activity";
import { NewWorkspaceDialog } from "./NewWorkspaceDialog";
import { workspacesQueryOptions } from "./queries";
import { WorkspaceCard, WorkspaceCardsSkeleton } from "./WorkspaceCard";

export interface WorkspaceListProps {
  showArchived: boolean;
  onShowArchivedChange: (show: boolean) => void;
}

/**
 * Every workspace as a row with its next post and what waits on it, most recently updated first;
 * archived ones behind a switch.
 */
export function WorkspaceList({ showArchived, onShowArchivedChange }: WorkspaceListProps) {
  const id = useId();
  const query = useQuery(workspacesQueryOptions());
  const activity = useActivity();

  if (query.isPending) return <WorkspaceCardsSkeleton />;

  if (query.isError) {
    return (
      <ErrorState
        title="Couldn't load workspaces"
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  if (query.data.length === 0) {
    return (
      <EmptyState
        icon={FolderIcon}
        title="No workspaces yet"
        description="Start one for each brand or series. Its channels, calendar, library and research live inside it."
        action={
          <NewWorkspaceDialog>
            <Button>
              <PlusIcon aria-hidden="true" />
              New workspace
            </Button>
          </NewWorkspaceDialog>
        }
      />
    );
  }

  const active = query.data.filter((workspace) => workspace.status === "active");
  const archived = query.data.filter((workspace) => workspace.status === "archived");

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      {active.length === 0 ? (
        <EmptyState
          size="compact"
          icon={FolderIcon}
          title="No active workspaces"
          description="Every workspace is archived. Create a new one to get going again."
        />
      ) : (
        <Cards title="Active" label="Active workspaces" workspaces={active} activity={activity} />
      )}

      {archived.length > 0 ? (
        <div className="flex items-center gap-2.5">
          <Switch
            id={`${id}-archived`}
            checked={showArchived}
            onCheckedChange={onShowArchivedChange}
          />
          <Label htmlFor={`${id}-archived`} className="font-normal text-control">
            Show archived
            <span className="text-muted-foreground text-xs tnum">{archived.length}</span>
          </Label>
        </div>
      ) : null}

      {showArchived && archived.length > 0 ? (
        <Cards
          title={
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <ArchiveIcon aria-hidden="true" className="size-4" />
              Archived
            </span>
          }
          label="Archived workspaces"
          workspaces={archived}
          activity={activity}
        />
      ) : null}
    </div>
  );
}

/**
 * The coming days' posts and the approvals inbox of every workspace, two requests in all. Undefined
 * while either loads; a failure leaves the rows without these columns rather than failing the list.
 */
function useActivity(): { map: Map<string, WorkspaceActivity> | undefined; now: number } {
  const now = useNow();
  const day = new Date(now).toISOString().slice(0, 10);
  const key = useMemo(() => {
    const from = Date.parse(`${day}T00:00:00Z`);
    return calendarQueryKey(
      new Date(from).toISOString(),
      new Date(from + (ACTIVITY_DAYS + 1) * 86_400_000).toISOString(),
      [],
      [],
    );
  }, [day]);
  const calendar = useQuery(calendarQueryOptions(key));
  const approvals = useQuery(approvalsQueryOptions(null));
  const settled = !calendar.isPending && !approvals.isPending;
  const map = useMemo(
    () =>
      settled ? activityByWorkspace(calendar.data?.posts ?? [], approvals.data, now) : undefined,
    [settled, calendar.data, approvals.data, now],
  );
  return { map, now };
}

function Cards({
  title,
  label,
  workspaces,
  activity,
}: {
  title: ReactNode;
  label: string;
  workspaces: Workspace[];
  activity: ReturnType<typeof useActivity>;
}) {
  return (
    <SectionCard title={title} note={workspaces.length} flush>
      <ul aria-label={label}>
        {workspaces.map((workspace) => (
          <li key={workspace.id} className="min-w-0 border-divider border-t">
            <WorkspaceCard
              workspace={workspace}
              activity={activity.map ? activityOf(activity.map, workspace.id) : undefined}
              now={activity.now}
            />
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
