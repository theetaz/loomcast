import { isRunnableTool, type StudioRun } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Progress } from "@loomcast/ui/components/progress";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CheckIcon,
  ClockIcon,
  CopyIcon,
  LoaderCircleIcon,
  RotateCwIcon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { RelativeTime } from "@/components/RelativeTime";
import { DeviceChip } from "@/features/devices/DeviceChip";
import { devicesCapacityQueryOptions, onlineMacs } from "@/features/devices/queries";
import { errorMessage } from "@/lib/api";
import { formatElapsed, plural, runPercent, runPhase, toolCommand } from "./format";
import { ModelChip } from "./ModelChip";
import {
  projectQueryOptions,
  runDetailQueryOptions,
  useCancelRun,
  useRetryNow,
  useReviewRun,
  useStartRun,
} from "./queries";
import { canCheckByEye } from "./review";
import {
  FAILURE_ACTION_LABELS,
  type FailureAction,
  failureView,
  reviewPhase,
  runLabel,
  type WaitView,
  waitedLongForMac,
  waitView,
  warningText,
} from "./run-words";
import { useSourceActions } from "./source-actions";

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
  /**
   * Whether any studio agent is connected. Decides a queued row only when the server sent no
   * wait reason (`run.wait`).
   */
  agentOnline: boolean;
  /** Paired Macs online now, for "Both Macs are busy". */
  onlineMacs?: number;
  /** The run's source platform, for "Instagram asked us to slow down". */
  platform?: string | null;
  readOnly: boolean;
  onCancel: () => void;
  cancelling: boolean;
  /** Left out when the run cannot be run again from here. */
  onRunAgain?: () => void;
  /** "Try now" on a run that waits to be retried. */
  onTryNow?: () => void;
  tryingNow?: boolean;
  /** "Analyse again on any Mac" on a review whose Mac is offline. */
  onAnalyseAgain?: () => void;
  /** The ways on from a failed row its error kind offers; one without a handler is left out. */
  failureActions?: Partial<Record<FailureAction, () => void>>;
  /** "Check by eye" on a succeeded analysis that has no review yet. */
  onCheckByEye?: () => void;
  checkingByEye?: boolean;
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
  onlineMacs: macs = 0,
  platform = null,
  readOnly,
  onCancel,
  cancelling,
  onRunAgain,
  onTryNow,
  tryingNow = false,
  onAnalyseAgain,
  failureActions = {},
  onCheckByEye,
  checkingByEye = false,
  selected = false,
  onSelect,
  children,
}: RunRowProps) {
  const id = useId();
  const [showLog, setShowLog] = useState(false);
  const [showWarnings, setShowWarnings] = useState(false);
  const failure = run.status === "failed" ? failureView(run, platform) : null;
  const running = run.status === "running";
  const now = useSecondTicker(running);
  const duration = runDuration(run, now);
  const percent = runPercent(run.progress);
  const command = runLabel(run);
  const recorded = run.executor === "external";
  // A run an outside agent recorded keeps its tag and names no Mac.
  const chip = run.device && !recorded ? <DeviceChip device={run.device} /> : null;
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
      {run.model ? <ModelChip model={run.model} className="ml-1.5 align-middle" /> : null}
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
    body = (
      <WaitBody
        view={waitView(run, { agentOnline, onlineMacs: macs, platform })}
        tool={tool}
        readOnly={readOnly || recorded}
        urgent={waitedLongForMac(run, Date.now())}
        onTryNow={onTryNow}
        tryingNow={tryingNow}
        onAnalyseAgain={onAnalyseAgain}
      />
    );
  } else if (running) {
    body = (
      <>
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-status-blue motion-safe:animate-spin"
        />
        {tool}
        {run.kind === "review" && reviewPhase(run.progress) ? (
          <span className="text-muted-foreground tabular-nums">{reviewPhase(run.progress)}</span>
        ) : percent !== null ? (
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
        {chip}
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
        {run.warnings.length > 0 ? (
          <button
            type="button"
            aria-expanded={showWarnings}
            aria-controls={`${id}-warnings`}
            onClick={() => setShowWarnings((open) => !open)}
            className="inline-flex h-5 items-center gap-1 rounded-sm px-1 text-status-amber tabular-nums outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            <TriangleAlertIcon aria-hidden="true" className="size-3" />
            {plural(run.warnings.length, "warning", "warnings")}
          </button>
        ) : null}
        {chip}
        {onCheckByEye && !readOnly && !recorded ? (
          <Button
            size="xs"
            variant="outline"
            className="ml-auto"
            disabled={checkingByEye}
            onClick={onCheckByEye}
          >
            <ButtonLabel labels={["Check by eye", "Queuing…"]}>
              {checkingByEye ? "Queuing…" : "Check by eye"}
            </ButtonLabel>
          </Button>
        ) : null}
      </>
    );
  } else {
    const failed = failure !== null;
    const ways = failure?.actions.filter((action) => failureActions[action]) ?? [];
    body = (
      <>
        <StatusDot tone={failed ? "red" : "gray"} className="size-2" />
        {tool}
        <span
          data-slot="failure"
          className={cn("min-w-0", failed ? "text-status-red" : "text-muted-foreground")}
        >
          {failure ? failure.text : "Cancelled"}
        </span>
        {chip}
        <span className="ml-auto flex flex-wrap items-center gap-1">
          {readOnly
            ? null
            : ways.map((action) => (
                <Button
                  key={action}
                  size="xs"
                  variant="outline"
                  onClick={() => failureActions[action]?.()}
                >
                  {action === "upload_instead" ? <UploadIcon aria-hidden="true" /> : null}
                  {action === "run_on_mac" ? <CopyIcon aria-hidden="true" /> : null}
                  {FAILURE_ACTION_LABELS[action]}
                </Button>
              ))}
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
          {readOnly || recorded || !onRunAgain ? null : (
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
      {failure?.saved ? (
        <p className="pl-5 text-small text-muted-foreground tabular-nums">{failure.saved}</p>
      ) : null}
      {showWarnings ? (
        <ul
          id={`${id}-warnings`}
          aria-label={`Warnings of ${command}`}
          className="flex flex-col gap-1 rounded-md bg-status-amber/10 px-3 py-2 text-small text-text-2"
        >
          {run.warnings.map((warning, index) => (
            <li key={`${warning.code}:${index}`} className="flex gap-2">
              <TriangleAlertIcon
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0 text-status-amber"
              />
              {warningText(warning)}
            </li>
          ))}
        </ul>
      ) : null}
      {children}
      {showLog ? <RunLog id={`${id}-log`} runId={run.id} /> : null}
    </li>
  );
}

/** A queued row: why it waits, and the way on when there is one. */
function WaitBody({
  view,
  tool,
  readOnly,
  urgent,
  onTryNow,
  tryingNow,
  onAnalyseAgain,
}: {
  view: WaitView;
  tool: ReactNode;
  readOnly: boolean;
  /** The run waited a day for its offline Mac: "Analyse again on any Mac" comes first. */
  urgent: boolean;
  onTryNow: (() => void) | undefined;
  tryingNow: boolean;
  onAnalyseAgain: (() => void) | undefined;
}) {
  const icon =
    view.tone === "amber" ? (
      <StatusDot tone="amber" className="size-2" />
    ) : view.tone === "clock" ? (
      <ClockIcon aria-hidden="true" className="size-3.5 shrink-0 text-status-amber" />
    ) : (
      <LoaderCircleIcon
        aria-hidden="true"
        className="size-3.5 shrink-0 text-status-blue motion-safe:animate-spin"
      />
    );
  return (
    <>
      {icon}
      {tool}
      <span data-slot="wait-reason" className="min-w-0 text-muted-foreground">
        {view.text}
        {view.action === "devices" ? (
          <>
            {" "}
            <Link
              to="/settings/devices"
              className="underline underline-offset-2 hover:text-foreground"
            >
              Devices
            </Link>
          </>
        ) : null}
      </span>
      {view.action === "try_now" && onTryNow && !readOnly ? (
        <Button size="xs" variant="outline" disabled={tryingNow} onClick={onTryNow}>
          <ButtonLabel labels={["Try now", "Trying…"]}>
            {tryingNow ? "Trying…" : "Try now"}
          </ButtonLabel>
        </Button>
      ) : null}
      {view.action === "analyse_again" && onAnalyseAgain && !readOnly ? (
        <Button size="xs" variant={urgent ? "default" : "outline"} onClick={onAnalyseAgain}>
          Analyse again on any Mac
        </Button>
      ) : null}
    </>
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
 * A run row wired to the API: Cancel, Try now, and Run again (a tool with the same arguments and
 * source; a review of the same analysis). It reads the Macs' load and the run's source from the
 * caches the page already has.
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
  const retryNow = useRetryNow();
  const review = useReviewRun();
  const start = useStartRun(run.studioProjectId);
  const capacity = useQuery(devicesCapacityQueryOptions());
  // The project is already loaded wherever a run row shows; this only reads it.
  const project = useQuery({ ...projectQueryOptions(run.studioProjectId), enabled: false });
  const source = run.sourceId
    ? project.data?.sources.find((entry) => entry.id === run.sourceId)
    : undefined;
  const fail = (error: unknown) => toast.error(errorMessage(error));
  const sourceActions = useSourceActions();
  const tool = run.tool;
  const runAgain =
    run.kind === "tool" && isRunnableTool(tool)
      ? () =>
          start.mutate(
            {
              tool,
              ...(Object.keys(run.args).length > 0 ? { args: run.args } : {}),
              ...(run.sourceId ? { sourceId: run.sourceId } : {}),
              ...(run.stage ? { stage: run.stage } : {}),
            },
            { onError: fail },
          )
      : undefined;
  // A review whose analysis is gone or out of reach: analyse on any Mac, then review there.
  const sourceId = run.sourceId;
  const analyseAgain = sourceId
    ? () =>
        start.mutate(
          { tool: "cm.analyze", sourceId, followUps: ["review"] },
          {
            onSuccess: () => toast.success("Analyse queued on any free Mac, then the eye review"),
            onError: fail,
          },
        )
    : undefined;
  const url = source?.url;
  const failureActions: Partial<Record<FailureAction, () => void>> = {
    ...(sourceActions ? { upload_instead: sourceActions.pickFile } : {}),
    ...(url
      ? {
          run_on_mac: () => {
            // The Mac's own cm can use its browser's login; an agent then records the run.
            const command = `${toolCommand(tool)} --deep ${url}`;
            void navigator.clipboard?.writeText(command).then(() =>
              toast.success("Command copied", {
                description: `Run ${command} on the Mac. Its agent records the run here.`,
              }),
            );
          },
        }
      : {}),
    ...(analyseAgain ? { analyse_again: analyseAgain } : {}),
  };
  return (
    <RunRow
      run={run}
      agentOnline={agentOnline}
      failureActions={failureActions}
      onlineMacs={onlineMacs(capacity.data)}
      platform={source?.platform ?? null}
      readOnly={readOnly}
      cancelling={cancel.isPending}
      onCancel={() => cancel.mutate(run.id, { onError: fail })}
      tryingNow={retryNow.isPending}
      {...(project.data && canCheckByEye(run, project.data.runs)
        ? {
            onCheckByEye: () => review.mutate(run.id, { onError: fail }),
            checkingByEye: review.isPending,
          }
        : {})}
      onTryNow={() => retryNow.mutate(run.id, { onError: fail })}
      {...(runAgain ? { onRunAgain: runAgain } : {})}
      {...(analyseAgain && run.kind === "review" ? { onAnalyseAgain: analyseAgain } : {})}
      {...(selected !== undefined ? { selected } : {})}
      {...(onSelect ? { onSelect } : {})}
    >
      {children}
    </RunRow>
  );
}
