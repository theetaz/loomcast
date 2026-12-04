import type { ScheduledTask } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { CircleCheckIcon, ClockIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useId } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { StaleListPill } from "@/components/StaleListPill";
import { TablePagination } from "@/components/TablePagination";
import { PublisherBanner } from "@/features/channels/PublisherBanner";
import { publisherStatusQueryOptions } from "@/features/channels/queries";
import { SettingsCard, TableSkeleton } from "@/features/settings/SettingsCard";
import { Fact, Facts, IconTile } from "@/features/settings/SettingsSection";
import { errorMessage } from "@/lib/api";
import { type PageSearch, pageOf, usePagedQuery } from "@/lib/page-search";
import { clearListStale } from "@/lib/stale-lists";
import { useNow } from "@/lib/use-now";
import {
  retryRefusal,
  TASK_PAGE_SIZE,
  taskKindLabel,
  taskListKey,
  tasksPageQueryOptions,
  taskTarget,
  useRetryTask,
  useSchedulerLive,
} from "./queries";
import { TASK_VIEWS, type TaskView } from "./search";

const isTaskView = (value: string): value is TaskView =>
  (TASK_VIEWS as readonly string[]).includes(value);

const VIEW_LABELS: Record<TaskView, string> = { dead: "Dead", failed: "Failed" };

const EMPTY: Record<TaskView, { title: string; description: string }> = {
  dead: {
    title: "No dead tasks",
    description: "A task lands here when every attempt failed. Retry it once the cause is fixed.",
  },
  failed: {
    title: "No failed tasks",
    description: "A task lands here when it hit an error that retrying on its own can't fix.",
  },
};

/** A scheduler that hasn't ticked for this long is worth a look. */
const STALE_TICK_MS = 5 * 60_000;

/**
 * Settings → Scheduler: the scheduler's last run and the server's publishing switches, and the
 * tasks it gave up on (dead, or failed for good) with their last error and a Retry button.
 */
export function SchedulerSettings({
  view,
  onViewChange,
  paging,
}: {
  view: TaskView;
  onViewChange: (view: TaskView) => void;
  /** The page and rows per page in the address. */
  paging: PageSearch;
}) {
  useSchedulerLive();
  const { page, pageSize } = pageOf(paging, TASK_PAGE_SIZE);
  const query = usePagedQuery((target) => tasksPageQueryOptions(view, target, pageSize), page);
  const tasks = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const listKey = taskListKey(view);
  const readAt = query.isPlaceholderData ? 0 : query.dataUpdatedAt;
  useEffect(() => {
    if (readAt > 0) clearListStale(listKey);
  }, [readAt, listKey]);

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <SchedulerHealth />
      <SettingsCard
        title="Tasks needing attention"
        count={query.isSuccess ? total : null}
        busy={query.isPending || query.isPlaceholderData}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <StaleListPill
              listKey={listKey}
              onRefresh={() => void query.refetch()}
              refreshing={query.isRefetching}
            />
            <ToggleGroup
              type="single"
              aria-label="Task status"
              value={view}
              onValueChange={(value) => {
                if (isTaskView(value)) onViewChange(value);
              }}
            >
              {TASK_VIEWS.map((entry) => (
                <ToggleGroupItem key={entry} value={entry} className="px-3">
                  {VIEW_LABELS[entry]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        }
      >
        {query.isPending ? (
          <TableSkeleton columns={["w-24", "w-40", "w-12", "w-14"]} />
        ) : query.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load scheduled tasks"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : tasks.length === 0 ? (
          <EmptyState
            size="compact"
            icon={CircleCheckIcon}
            title={EMPTY[view].title}
            description={EMPTY[view].description}
          />
        ) : (
          <Table
            aria-label={`${VIEW_LABELS[view]} tasks`}
            className={cn(
              "table-fixed transition-opacity duration-150 motion-reduce:transition-none",
              query.isPlaceholderData && "pointer-events-none opacity-60",
            )}
          >
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-1/3 md:w-1/4">Task</TableHead>
                <TableHead className="hidden w-1/6 md:table-cell">For</TableHead>
                <TableHead className="hidden w-20 sm:table-cell">Attempts</TableHead>
                <TableHead>Last error</TableHead>
                <TableHead className="hidden w-20 text-right sm:table-cell">When</TableHead>
                <TableHead className="w-28">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tasks.map((task) => (
                <TaskRow key={task.id} task={task} />
              ))}
            </TableBody>
          </Table>
        )}
        {query.data && tasks.length > 0 ? (
          <TablePagination
            page={page}
            pageSize={pageSize}
            defaultSize={TASK_PAGE_SIZE}
            total={total}
            pageCount={Math.max(1, Math.ceil(total / pageSize))}
            noun={["task", "tasks"]}
            pending={query.isPlaceholderData}
          />
        ) : null}
      </SettingsCard>
    </div>
  );
}

function SchedulerHealth() {
  const now = useNow();
  const { data } = useQuery(publisherStatusQueryOptions());
  const headingId = useId();
  const stale = data?.lastTickAt != null && now - Date.parse(data.lastTickAt) > STALE_TICK_MS;
  const tone: StatusTone = !data
    ? "gray"
    : data.lastTickAt === null || stale || !data.enabled
      ? "amber"
      : "green";

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={data ? undefined : true}
      className="flex flex-col overflow-hidden rounded-xl bg-card shadow-card"
    >
      <div className="flex items-center gap-4 p-(--card-pad)">
        <IconTile icon={ClockIcon} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id={headingId} className="text-heading text-foreground">
            Scheduler
          </h2>
          {data ? (
            <p className="flex items-center gap-2 text-sm text-text-2">
              <StatusDot tone={tone} />
              {data.lastTickAt === null ? (
                <span>The scheduler hasn't run yet.</span>
              ) : (
                <span>
                  The scheduler last ran <RelativeTime value={data.lastTickAt} format="relative" />
                  {stale ? ". Check that the server is running." : "."}
                </span>
              )}
            </p>
          ) : (
            <Skeleton className="h-4 w-56" />
          )}
        </div>
      </div>
      <Facts>
        <Fact label="Mode">{data ? (data.mode === "live" ? "Live" : "Dry run") : "—"}</Fact>
        <Fact label="Publishing">{data ? (data.enabled ? "On" : "Paused") : "—"}</Fact>
        <Fact label="Last run">
          {data?.lastTickAt ? <RelativeTime value={data.lastTickAt} format="relative" /> : "—"}
        </Fact>
      </Facts>
      <PublisherBanner className="rounded-none border-0 border-divider border-t bg-transparent px-(--card-pad)" />
    </section>
  );
}

function TaskRow({ task }: { task: ScheduledTask }) {
  // One mutation per row, so retries on several rows run side by side.
  const retry = useRetryTask();
  const label = taskKindLabel(task.kind);
  const when = task.finishedAt ?? task.runAt;

  const onRetry = () =>
    retry.mutate(task, {
      onSuccess: () => toast.success("Task queued again", { description: label }),
      onError: (error) =>
        toast.error("Couldn't retry the task", {
          description: retryRefusal(error) ?? errorMessage(error),
        }),
    });

  return (
    <TableRow className="align-top" data-task-id={task.id}>
      <TableCell className="h-auto py-3">
        <span className="block truncate font-medium text-foreground">{label}</span>
        <span className="block truncate font-mono text-muted-foreground text-xs">{task.kind}</span>
      </TableCell>
      <TableCell className="hidden h-auto py-3 md:table-cell">
        <span className="block truncate font-mono text-text-2 text-xs">{taskTarget(task)}</span>
      </TableCell>
      <TableCell className="hidden h-auto py-3 sm:table-cell">
        <span className="text-text-2 tnum">
          {task.attempts}/{task.maxAttempts}
        </span>
      </TableCell>
      <TableCell className="h-auto whitespace-normal py-3">
        {task.lastError ? (
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="inline-flex items-center gap-2 font-mono text-foreground text-xs">
              <StatusDot tone="red" />
              {task.lastError.code}
            </span>
            <span className="line-clamp-2 break-words text-sm text-text-2">
              {task.lastError.message}
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground text-sm">No error recorded</span>
        )}
      </TableCell>
      <TableCell className="hidden h-auto py-3 text-right text-text-2 tnum sm:table-cell">
        <RelativeTime value={when} />
      </TableCell>
      <TableCell className="h-auto py-2 text-right">
        <Button
          size="sm"
          variant="outline"
          disabled={retry.isPending}
          onClick={onRetry}
          aria-label={`Retry ${label}`}
        >
          <RotateCcwIcon aria-hidden="true" />
          <ButtonLabel labels={["Retry", "Retrying…"]}>
            {retry.isPending ? "Retrying…" : "Retry"}
          </ButtonLabel>
        </Button>
      </TableCell>
    </TableRow>
  );
}
