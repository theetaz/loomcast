import { isRunnableTool, type StudioRun } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Progress } from "@loomcast/ui/components/progress";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckIcon, LoaderCircleIcon, RotateCwIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { RelativeTime } from "@/components/RelativeTime";
import { errorMessage } from "@/lib/api";
import { formatElapsed, plural, runPercent, runPhase, toolCommand } from "./format";
import { runDetailQueryOptions, useCancelRun, useStartRun } from "./queries";

/** Lines of a failed run's log that "Details" shows. */
export const DETAIL_LOG_LINES = 20;

/** The current time, every second while `active`; for a running tool's elapsed time. */
export function useSecondTicker(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** How long a run took, or has taken so far. */
export function runDuration(run: StudioRun, now: number): number | null {
  if (!run.startedAt) return null;
  const end = run.finishedAt ? Date.parse(run.finishedAt) : now;
  return Math.max(0, end - Date.parse(run.startedAt));
}

export interface RunRowProps {
  run: StudioRun;
  /** Whether any studio agent is connected: a queued run waits for one or for a free slot. */
  agentOnline: boolean;
  readOnly: boolean;
  onCancel: () => void;
  cancelling: boolean;
  onRunAgain: () => void;
  /** A finished run's rows can be selected to read its outputs. */
  selected?: boolean;
  onSelect?: () => void;
  /** Chips of a succeeded run's outputs. */
  children?: ReactNode;
}

/**
 * One run under its source, in the words of its state: waiting for an agent (or for one to come
 * online), running with its progress and elapsed time, done with its outputs, failed with the
 * reason and the log, or cancelled. A run an outside agent recorded says so.
 */
export function RunRow({
  run,
  agentOnline,
  readOnly,
  onCancel,
  cancelling,
  onRunAgain,
  selected = false,
  onSelect,
  children,
}: RunRowProps) {
  const id = useId();
  const [showLog, setShowLog] = useState(false);
  const running = run.status === "running";
  const now = useSecondTicker(running);
  const duration = runDuration(run, now);
  const percent = runPercent(run.progress);
  const command = toolCommand(run.tool);
  const recorded = run.executor === "external";
  const selectable = run.status === "succeeded" && onSelect !== undefined;

  const tool = (
    <span className="font-mono text-2xs text-foreground">
      {selectable ? (
        <button
          type="button"
          data-run-select=""
          aria-pressed={selected}
          aria-label={`${command}, outputs`}
          onClick={onSelect}
          className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {command}
        </button>
      ) : (
        command
      )}
    </span>
  );
  const tag = recorded ? (
    <span
      className="rounded-sm bg-secondary px-1.5 py-0.5 text-2xs text-muted-foreground"
      title={`Recorded by ${run.requestedBy.label}`}
    >
      recorded · {run.requestedBy.label}
    </span>
  ) : null;

  let body: ReactNode;
  if (run.status === "queued") {
    body = agentOnline ? (
      <>
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-status-blue motion-safe:animate-spin"
        />
        {tool}
        <span className="text-muted-foreground">Waiting for the studio agent</span>
      </>
    ) : (
      <>
        <StatusDot tone="amber" className="size-2" />
        {tool}
        <span className="text-muted-foreground">
          No studio agent is online. It starts when one connects.{" "}
          <Link
            to="/settings/devices"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Devices
          </Link>
        </span>
      </>
    );
  } else if (running) {
    body = (
      <>
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-status-blue motion-safe:animate-spin"
        />
        {tool}
        {percent !== null ? (
          <span className="flex min-w-24 flex-1 items-center gap-2">
            <Progress
              value={percent}
              aria-label={`${command} progress`}
              className="max-w-40 flex-1"
            />
            <span className="text-muted-foreground tabular-nums">
              {run.progress?.phase ? `${run.progress.phase} ` : ""}
              {percent}%
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground tabular-nums">
            {runPhase(run.progress) ?? "Starting"}
          </span>
        )}
        {duration !== null ? (
          <span className="text-muted-foreground tabular-nums">{formatElapsed(duration)}</span>
        ) : null}
        {readOnly || recorded ? null : (
          <Button
            size="xs"
            variant="ghost"
            className="ml-auto"
            disabled={cancelling}
            aria-label={`Cancel ${command}`}
            onClick={onCancel}
          >
            <ButtonLabel labels={["Cancel", "Cancelling…"]}>
              {cancelling ? "Cancelling…" : "Cancel"}
            </ButtonLabel>
          </Button>
        )}
      </>
    );
  } else if (run.status === "succeeded") {
    body = (
      <>
        <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-status-green" />
        {tool}
        {duration !== null ? (
          <span className="text-muted-foreground tabular-nums">{formatElapsed(duration)}</span>
        ) : null}
        <span className="text-muted-foreground tabular-nums">
          {plural(run.artifactCount, "output", "outputs")}
        </span>
      </>
    );
  } else {
    const failed = run.status === "failed";
    body = (
      <>
        <StatusDot tone={failed ? "red" : "gray"} className="size-2" />
        {tool}
        <span className={cn("min-w-0", failed ? "text-status-red" : "text-muted-foreground")}>
          {failed ? (run.error?.message ?? "The run failed.") : "Cancelled"}
        </span>
        <span className="ml-auto flex items-center gap-1">
          {failed ? (
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={showLog}
              aria-controls={`${id}-log`}
              onClick={() => setShowLog((open) => !open)}
            >
              Details
            </Button>
          ) : null}
          {readOnly || recorded ? null : (
            <Button size="xs" variant="outline" onClick={onRunAgain}>
              <RotateCwIcon aria-hidden="true" />
              Run again
            </Button>
          )}
        </span>
      </>
    );
  }

  return (
    <li
      data-run-id={run.id}
      data-status={run.status}
      className={cn(
        "-mx-2 flex flex-col gap-1.5 rounded-md px-2 py-1.5",
        selected && "bg-secondary ring-1 ring-border",
      )}
    >
      <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-control">
        {body}
        {tag}
        {run.status === "queued" ? (
          <RelativeTime
            value={run.createdAt}
            className="ml-auto text-small text-muted-foreground"
          />
        ) : null}
      </div>
      {children}
      {showLog ? <RunLog id={`${id}-log`} runId={run.id} /> : null}
    </li>
  );
}

function RunLog({ id, runId }: { id: string; runId: string }) {
  const query = useQuery(runDetailQueryOptions(runId));
  const lines = query.data?.log.slice(-DETAIL_LOG_LINES) ?? [];
  return (
    <div id={id} className="rounded-md bg-muted">
      {query.isPending ? (
        <p className="px-3 py-2 text-small text-muted-foreground">Loading the log…</p>
      ) : query.isError ? (
        <p className="px-3 py-2 text-small text-destructive">{errorMessage(query.error)}</p>
      ) : lines.length === 0 ? (
        <p className="px-3 py-2 text-small text-muted-foreground">The run left no log.</p>
      ) : (
        <ScrollArea orientation="horizontal" aria-label="Last lines of the log" role="region">
          <pre className="px-3 py-2 font-mono text-2xs text-text-2 leading-relaxed">
            {lines.join("\n")}
          </pre>
        </ScrollArea>
      )}
    </div>
  );
}

/**
 * A run row wired to the API: Cancel and Run again (the same tool, arguments and source). Run
 * again is offered only for tools Loomcast can run.
 */
export function ProjectRunRow({
  run,
  agentOnline,
  readOnly,
  selected,
  onSelect,
  children,
}: Pick<RunRowProps, "run" | "agentOnline" | "readOnly" | "selected" | "onSelect" | "children">) {
  const cancel = useCancelRun();
  const start = useStartRun(run.studioProjectId);
  const tool = run.tool;
  return (
    <RunRow
      run={run}
      agentOnline={agentOnline}
      readOnly={readOnly || !isRunnableTool(tool)}
      cancelling={cancel.isPending}
      onCancel={() =>
        cancel.mutate(run.id, { onError: (error) => toast.error(errorMessage(error)) })
      }
      onRunAgain={() => {
        if (!isRunnableTool(tool)) return;
        start.mutate(
          {
            tool,
            ...(Object.keys(run.args).length > 0 ? { args: run.args } : {}),
            ...(run.sourceId ? { sourceId: run.sourceId } : {}),
            ...(run.stage ? { stage: run.stage } : {}),
          },
          { onError: (error) => toast.error(errorMessage(error)) },
        );
      }}
      {...(selected !== undefined ? { selected } : {})}
      {...(onSelect ? { onSelect } : {})}
    >
      {children}
    </RunRow>
  );
}
