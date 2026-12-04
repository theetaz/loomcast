import type { StudioRun } from "@loomcast/contracts";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { RelativeTime } from "@/components/RelativeTime";
import { toolCommand } from "./format";

const STATUS_TEXT: Record<StudioRun["status"], string> = {
  queued: "Queued",
  running: "Running",
  succeeded: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** One run under its source: the tool, its state and when it started. */
export function RunRow({ run }: { run: StudioRun }) {
  return (
    <li
      data-run-id={run.id}
      className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 text-control"
    >
      <StatusDot kind="job" status={run.status} />
      <span className="font-mono text-2xs text-foreground">{toolCommand(run.tool)}</span>
      <span className="text-muted-foreground">{STATUS_TEXT[run.status]}</span>
      <RelativeTime value={run.createdAt} className="ml-auto text-small text-muted-foreground" />
    </li>
  );
}
