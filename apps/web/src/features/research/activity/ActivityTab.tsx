import {
  RESEARCH_TASK_KINDS,
  type ResearchPage,
  type ResearchTask,
  type ResearchTaskKind,
  STUDIO_RUN_STATUSES,
  type StudioRunStatus,
  type Workspace,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Progress } from "@loomcast/ui/components/progress";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { cn } from "@loomcast/ui/lib/cn";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ActivityIcon, ClockIcon, LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { DeviceChip } from "@/features/devices/DeviceChip";
import { devicesCapacityQueryOptions, onlineMacs } from "@/features/devices/queries";
import { StudioMacsStrip } from "@/features/devices/StudioMacsStrip";
import { formatElapsed, runPercent, runPhase } from "@/features/studio-projects/format";
import { useSecondTicker } from "@/features/studio-projects/RunRow";
import { errorMessage } from "@/lib/api";
import { NO_VALUE, pageLabel, pageName } from "../format";
import { researchPagePath } from "../links";
import {
  researchPagesQueryOptions,
  researchTasksTableQueryOptions,
  useCancelTask,
  useRetryTaskNow,
} from "../queries";
import { HrefLink } from "../shell/HrefLink";
import { ActivityFeed } from "./ActivityFeed";
import {
  TASK_KIND_LABELS,
  TASK_STATUS_LABELS,
  taskFailureText,
  taskWaitView,
  taskWarnings,
} from "./task-words";

const ALL = "all";

const COLUMNS = [
  "What",
  "Page",
  "Status",
  "Mac",
  "Attempt",
  "Started",
  "Duration",
  "Error kind",
] as const;

interface Filters {
  status: StudioRunStatus | typeof ALL;
  kind: ResearchTaskKind | typeof ALL;
  deviceId: string;
}

/** How long a task took, or has taken so far. */
export function taskDuration(task: ResearchTask, now: number): number | null {
  if (!task.startedAt) return null;
  const end = task.finishedAt ? Date.parse(task.finishedAt) : now;
  return Math.max(0, end - Date.parse(task.startedAt));
}

/**
 * Research > Activity: the budgets, the feed of what happened (`ActivityFeed`), and below it
 * every listing and extraction task, newest first, with its page,
 * status and progress, the Mac that took it, its attempt, when it started and how long it took,
 * and its error kind. A queued task says why it waits and a failed one what its kind means, in
 * the run row's words. Filters by status, kind and Mac; the Studio Macs strip sits above.
 */
export function ActivityTab({
  workspace,
  banner,
}: {
  workspace: Pick<Workspace, "id" | "slug">;
  /** What sits above the table, such as today's budgets. */
  banner?: ReactNode;
}) {
  const [filters, setFilters] = useState<Filters>({ status: ALL, kind: ALL, deviceId: ALL });
  const query = {
    ...(filters.status === ALL ? {} : { status: filters.status }),
    ...(filters.kind === ALL ? {} : { kind: filters.kind }),
    ...(filters.deviceId === ALL ? {} : { deviceId: filters.deviceId }),
  };
  const tasks = useInfiniteQuery(researchTasksTableQueryOptions(workspace.id, query));
  const pages = useQuery(researchPagesQueryOptions(workspace.id));
  const capacity = useQuery(devicesCapacityQueryOptions());
  const byId = new Map((pages.data?.items ?? []).map((page) => [page.id, page]));
  const items = tasks.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered =
    query.status !== undefined || query.kind !== undefined || query.deviceId !== undefined;

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      {banner}
      <ActivityFeed workspace={workspace} />
      <SectionCard
        title="Tasks"
        note="listings and extractions on the studio Macs"
        flush
        contentClassName="flex flex-col"
      >
        <StudioMacsStrip className="border-divider border-b px-(--card-pad)" />
        <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-divider border-b px-(--card-pad) py-3">
          <legend className="sr-only">Filter tasks</legend>
          <FilterSelect
            label="Status"
            value={filters.status}
            onChange={(status) =>
              setFilters((current) => ({ ...current, status: status as Filters["status"] }))
            }
            options={STUDIO_RUN_STATUSES.map((status) => ({
              value: status,
              label: TASK_STATUS_LABELS[status],
            }))}
          />
          <FilterSelect
            label="Kind"
            value={filters.kind}
            onChange={(kind) =>
              setFilters((current) => ({ ...current, kind: kind as Filters["kind"] }))
            }
            options={RESEARCH_TASK_KINDS.map((kind) => ({
              value: kind,
              label: TASK_KIND_LABELS[kind],
            }))}
          />
          <FilterSelect
            label="Mac"
            value={filters.deviceId}
            onChange={(deviceId) => setFilters((current) => ({ ...current, deviceId }))}
            options={(capacity.data?.devices ?? []).map((device) => ({
              value: device.id,
              label: device.name,
            }))}
          />
        </fieldset>
        {tasks.data === undefined ? (
          tasks.isError ? (
            <ErrorState
              size="compact"
              title="Couldn't load the tasks"
              error={tasks.error}
              onRetry={() => void tasks.refetch()}
              retrying={tasks.isFetching}
            />
          ) : (
            <TasksSkeleton />
          )
        ) : items.length === 0 ? (
          <EmptyState
            icon={ActivityIcon}
            size="compact"
            title={filtered ? "No tasks match" : "No research tasks yet"}
            description={
              filtered
                ? "Change the filters to see other tasks."
                : "Listings and extractions show here with the Mac that ran each."
            }
          />
        ) : (
          <>
            <Table aria-label="Research tasks">
              <TableHeader>
                <TableRow>
                  {COLUMNS.map((column) => (
                    <TableHead
                      key={column}
                      className={
                        column === "Attempt" || column === "Duration" ? "text-right" : undefined
                      }
                    >
                      {column}
                    </TableHead>
                  ))}
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    page={byId.get(task.pageId)}
                    workspace={workspace}
                    agentOnline={onlineMacs(capacity.data) > 0}
                    macs={onlineMacs(capacity.data)}
                  />
                ))}
              </TableBody>
            </Table>
            {tasks.hasNextPage ? (
              <div className="flex justify-center px-(--card-pad) pt-3">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={tasks.isFetchingNextPage}
                  onClick={() => void tasks.fetchNextPage()}
                >
                  <ButtonLabel labels={["Show more", "Loading…"]}>
                    {tasks.isFetchingNextPage ? "Loading…" : "Show more"}
                  </ButtonLabel>
                </Button>
              </div>
            ) : null}
          </>
        )}
      </SectionCard>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label} className="min-w-36">
        <span className="text-muted-foreground">{label}:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TaskRow({
  task,
  page,
  workspace,
  agentOnline,
  macs,
}: {
  task: ResearchTask;
  page: ResearchPage | undefined;
  workspace: Pick<Workspace, "id" | "slug">;
  agentOnline: boolean;
  macs: number;
}) {
  const running = task.status === "running";
  const now = useSecondTicker(running);
  const duration = taskDuration(task, now);
  return (
    <TableRow data-task-id={task.id} data-status={task.status}>
      <TableCell className="min-w-44">
        <span className="font-mono text-2xs text-foreground">{task.label}</span>
        <span className="block text-muted-foreground text-xs">{TASK_KIND_LABELS[task.kind]}</span>
      </TableCell>
      <TableCell className="min-w-32">
        {page ? (
          <HrefLink
            href={researchPagePath(workspace.slug, page.id)}
            aria-label={pageLabel(page)}
            className="text-foreground hover:underline"
          >
            {pageName(page)}
          </HrefLink>
        ) : (
          <span className="text-muted-foreground">{NO_VALUE}</span>
        )}
      </TableCell>
      <TableCell className="min-w-64 max-w-96">
        <TaskStatus
          task={task}
          platform={page?.platform ?? null}
          agentOnline={agentOnline}
          macs={macs}
        />
      </TableCell>
      <TableCell>{task.device ? <DeviceChip device={task.device} /> : NO_VALUE}</TableCell>
      <TableCell className="text-right tabular-nums">{task.attempt}</TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {task.startedAt ? <RelativeTime value={task.startedAt} /> : NO_VALUE}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {duration === null ? NO_VALUE : formatElapsed(duration)}
      </TableCell>
      <TableCell>
        {task.error ? (
          <code className="font-mono text-2xs text-text-2">{task.error.code}</code>
        ) : (
          NO_VALUE
        )}
      </TableCell>
      <TableCell>
        <TaskActions task={task} workspaceId={workspace.id} />
      </TableCell>
    </TableRow>
  );
}

/** The status cell: why a queued task waits, a running one's progress, a failure's meaning. */
function TaskStatus({
  task,
  platform,
  agentOnline,
  macs,
}: {
  task: ResearchTask;
  platform: string | null;
  agentOnline: boolean;
  macs: number;
}) {
  if (task.status === "queued") {
    const view = taskWaitView(task, { agentOnline, onlineMacs: macs, platform });
    const Icon =
      view.tone === "clock"
        ? ClockIcon
        : view.tone === "spinner"
          ? LoaderCircleIcon
          : TriangleAlertIcon;
    return (
      <span data-wait={task.wait?.reason ?? ""} className="flex items-start gap-1.5 text-sm">
        <Icon
          aria-hidden="true"
          className={cn(
            "mt-0.5 size-3.5 shrink-0",
            view.tone === "amber" ? "text-warning" : "text-muted-foreground",
            view.tone === "spinner" && "motion-safe:animate-spin",
          )}
        />
        <span className="text-pretty text-text-2">{view.text}</span>
      </span>
    );
  }
  if (task.status === "running") {
    const percent = runPercent(task.progress);
    return (
      <span className="flex flex-col gap-1 text-sm">
        <span className="text-text-2 tabular-nums">
          Running{task.progress ? ` · ${runPhase(task.progress)}` : ""}
          {percent === null ? "" : ` · ${percent}%`}
        </span>
        <Progress
          aria-label={`${task.label} progress`}
          value={percent ?? undefined}
          className="w-32"
        />
      </span>
    );
  }
  if (task.status === "failed") {
    return (
      <span className="flex flex-col gap-0.5 text-sm">
        <span className="font-medium text-destructive">Failed</span>
        <span className="text-pretty text-text-2">{taskFailureText(task, platform)}</span>
      </span>
    );
  }
  const warnings = taskWarnings(task);
  return (
    <span className="flex flex-col gap-0.5 text-sm">
      <span className="text-text-2">{TASK_STATUS_LABELS[task.status]}</span>
      {warnings.length > 0 ? (
        <span className="text-pretty text-warning text-xs" title={warnings.join("\n")}>
          {warnings.length === 1 ? warnings[0] : `${warnings.length} warnings: ${warnings[0]}`}
        </span>
      ) : null}
    </span>
  );
}

function TaskActions({ task, workspaceId }: { task: ResearchTask; workspaceId: string }) {
  const cancel = useCancelTask(workspaceId);
  const retry = useRetryTaskNow(workspaceId);
  const fail = (error: unknown) => toast.error(errorMessage(error));
  if (task.status === "queued" && task.wait?.reason === "backoff") {
    return (
      <div className="flex justify-end gap-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={retry.isPending}
          onClick={() => retry.mutate(task, { onError: fail })}
          aria-label={`Try ${task.label} now`}
        >
          Try now
        </Button>
        <CancelButton
          task={task}
          pending={cancel.isPending}
          onCancel={() => cancel.mutate(task, { onError: fail })}
        />
      </div>
    );
  }
  if (task.status === "queued" || task.status === "running") {
    return (
      <div className="flex justify-end">
        <CancelButton
          task={task}
          pending={cancel.isPending}
          onCancel={() => cancel.mutate(task, { onError: fail })}
        />
      </div>
    );
  }
  return null;
}

function CancelButton({
  task,
  pending,
  onCancel,
}: {
  task: ResearchTask;
  pending: boolean;
  onCancel: () => void;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={onCancel}
      aria-label={`Cancel ${task.label}`}
    >
      Cancel
    </Button>
  );
}

function TasksSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2 px-(--card-pad) py-3">
      {Array.from({ length: 8 }, (_, index) => (
        <Skeleton key={index} className="h-12 w-full" />
      ))}
    </div>
  );
}
