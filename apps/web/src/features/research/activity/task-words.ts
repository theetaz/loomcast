import type { ResearchTask, StudioRun } from "@loomcast/contracts";
import {
  type FailureView,
  failureView,
  type WaitContext,
  type WaitView,
  waitView,
  warningText,
} from "@/features/studio-projects/run-words";

// A research task waits, fails and retries exactly as a studio run does (spec 12b), so its row
// uses the run row's words: why it waits (3a) and what its error kind means (4c).

/** The fields of a run the run words read, filled from a task: a `cm` tool run with no outputs. */
function asRun(task: ResearchTask): StudioRun {
  return {
    ...task,
    kind: "tool",
    tool: task.kind === "list" ? "cm.research.page" : "cm.extract",
    artifactCount: 0,
  } as unknown as StudioRun;
}

/** Why a queued task waits, as a queued run's row says it. */
export function taskWaitView(task: ResearchTask, context: WaitContext): WaitView {
  return waitView(asRun(task), context);
}

/** What a failed task's error kind means, as a failed run's row says it. */
export function taskFailureText(task: ResearchTask, platform: string | null): FailureView["text"] {
  if (task.error?.code === "login_required") {
    return "This post needs a login. Loomcast never uses your accounts.";
  }
  return failureView(asRun(task), platform).text;
}

/** The task's warnings, one line each. */
export function taskWarnings(task: ResearchTask): string[] {
  return task.warnings.map(warningText);
}

export const TASK_KIND_LABELS = { list: "Listing", extract: "Extraction" } as const;

export const TASK_STATUS_LABELS = {
  queued: "Queued",
  running: "Running",
  succeeded: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
} as const;
