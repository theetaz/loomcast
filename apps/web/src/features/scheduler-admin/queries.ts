import type { ScheduledTask, ScheduledTaskKind } from "@loomcast/contracts";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, isApiError } from "@/lib/api";
import { useLiveEvent } from "@/lib/live";
import type { PageSize } from "@/lib/page-search";
import { markListStale } from "@/lib/stale-lists";
import type { TaskView } from "./search";

/** Tasks per page unless the address asks for another size. */
export const TASK_PAGE_SIZE: PageSize = 25;

export const schedulerKeys = {
  all: ["scheduler", "tasks"] as const,
  page: (status: TaskView, page: number, pageSize: number) =>
    ["scheduler", "tasks", status, page, pageSize] as const,
};

/** The key a task list is marked stale under, whatever its page or size. */
export function taskListKey(status: TaskView): string {
  return JSON.stringify(["scheduler-tasks", status]);
}

/** One numbered page of the tasks with a status, latest run first. */
export function tasksPageQueryOptions(status: TaskView, page: number, pageSize: number) {
  return queryOptions({
    queryKey: schedulerKeys.page(status, page, pageSize),
    queryFn: ({ signal }) =>
      api.request("scheduler.tasksPage", { query: { status, page, pageSize }, signal }),
    staleTime: 0,
  });
}

const KIND_LABELS: Record<ScheduledTaskKind, string> = {
  "cadence.plan": "Plan cadence slots",
  "cadence.produce": "Produce for a slot",
  "post.publish": "Publish a post",
  "post.check_status": "Check a post's status",
  "assets.cleanup": "Clean up uploads",
  "channel.refresh_token": "Refresh channel access",
  "channel.verify": "Verify channel access",
  "insights.pull": "Pull post insights",
  "research.refresh": "Refresh research pages",
  "research.thin_snapshots": "Thin research snapshots",
  "research.recompute": "Recompute research numbers",
  "research.metrics": "Refresh recent posts' numbers",
  "research.media": "Store research thumbnails",
  "research.ideas": "Rank research ideas",
  "archive.run": "Archive videos to Google Drive",
  "archive.restore": "Restore a video from Google Drive",
  "archive.backups": "Copy database backups to Google Drive",
};

export function taskKindLabel(kind: ScheduledTaskKind): string {
  return KIND_LABELS[kind] ?? kind;
}

/**
 * What a task is about, from the ids in its payload: `post 1a2b3c4d`. Payloads hold ids only, so
 * nothing private is shown. Tasks for everything (a daily sweep) say so.
 */
export function taskTarget(task: Pick<ScheduledTask, "payload">): string {
  const parts = Object.entries(task.payload)
    .filter(([key, value]) => key.endsWith("Id") && typeof value === "string")
    .map(([key, value]) => `${key.slice(0, -2)} ${String(value).slice(0, 8)}`);
  return parts.length > 0 ? parts.join(", ") : "All";
}

/** A task the scheduler gave up on marks the dead list stale; the rows on screen stay put. */
export function useSchedulerLive() {
  useLiveEvent("task.dead", () => markListStale(taskListKey("dead"), "created"));
}

/** Why a retry was refused, from `409 conflict` details. */
export function retryRefusal(error: unknown): string | null {
  if (!isApiError(error, 409)) return null;
  const details = (error.details ?? {}) as { reason?: string; status?: string };
  if (details.reason === "duplicate") {
    return "Another run of this task is already waiting or running.";
  }
  if (details.reason === "status") {
    return details.status
      ? `Only failed or dead tasks can be retried. This one is ${details.status} now.`
      : "Only failed or dead tasks can be retried.";
  }
  return error.message;
}

/**
 * Runs a failed or dead task again now, with a fresh set of attempts. The list is read again
 * either way: the task left it, or it changed meanwhile.
 */
export function useRetryTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (task: ScheduledTask) =>
      api.request("scheduler.retryTask", { params: { id: task.id } }),
    // The task leaves its list; reading the page again also lands on the last page if it was
    // the last row there.
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: schedulerKeys.all }),
    onError: (error) => {
      if (isApiError(error, 409) || isApiError(error, 404)) {
        void queryClient.invalidateQueries({ queryKey: schedulerKeys.all });
      }
    },
  });
}
