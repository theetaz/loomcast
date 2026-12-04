import {
  isActiveStudioRunStatus,
  type ResearchPage,
  type ResearchScanSummary,
  type ResearchTask,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { Progress } from "@loomcast/ui/components/progress";
import { useQuery } from "@tanstack/react-query";
import { ChevronDownIcon, ScanSearchIcon } from "lucide-react";
import { toast } from "sonner";
import { DeviceChip } from "@/features/devices/DeviceChip";
import { errorMessage, isApiError } from "@/lib/api";
import { CADENCE_LABELS, pageName, SCAN_STATUS } from "../format";
import { researchScanQueryOptions, useCancelScan, useRefreshPage, useUpdatePage } from "../queries";
import { ScanDialog } from "./ScanDialog";

const EXTRACT_POLICY_LABELS = {
  breakouts: "Breakouts",
  all_new: "Every new post",
  manual: "By hand",
} as const;

/**
 * The header's Refresh menu: refresh now, how often the page is refreshed and what a listing
 * extracts, and pausing or resuming it.
 */
export function RefreshMenu({ page }: { page: ResearchPage }) {
  const refresh = useRefreshPage();
  const update = useUpdatePage();
  const listable = page.platform !== "facebook" && page.status !== "archived";
  const set = (body: Parameters<typeof update.mutate>[0]["body"]) =>
    update.mutate(
      { page, body },
      { onError: (error) => toast.error(errorMessage(error, "Couldn't change the page.")) },
    );
  const refreshNow = () =>
    refresh.mutate(page, {
      onSuccess: () => toast.success(`Listing ${pageName(page)}`),
      onError: (error) =>
        toast.error(
          isApiError(error, 409)
            ? "This page is already being scanned."
            : errorMessage(error, "Couldn't refresh the page."),
        ),
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          Refresh
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem disabled={!listable || page.activeScan !== null} onSelect={refreshNow}>
          Refresh now
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Refresh</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={page.refreshCadence}
          onValueChange={(value) =>
            set({ refreshCadence: value as ResearchPage["refreshCadence"] })
          }
        >
          {(["daily", "weekly", "manual"] as const).map((cadence) => (
            <DropdownMenuRadioItem key={cadence} value={cadence} disabled={!listable}>
              {CADENCE_LABELS[cadence]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>A listing extracts</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={page.extractPolicy}
          onValueChange={(value) => set({ extractPolicy: value as ResearchPage["extractPolicy"] })}
        >
          {(["breakouts", "all_new", "manual"] as const).map((policy) => (
            <DropdownMenuRadioItem key={policy} value={policy}>
              {EXTRACT_POLICY_LABELS[policy]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        {page.status === "paused" ? (
          <DropdownMenuItem onSelect={() => set({ status: "active" })}>Resume</DropdownMenuItem>
        ) : page.status === "active" ? (
          <DropdownMenuItem onSelect={() => set({ status: "paused" })}>Pause</DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => set({ status: "active" })}>
            {page.status === "suggested" ? "Track" : "Restore"}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Scan now", the page's primary action. Disabled while a scan runs. */
export function ScanNowButton({ page }: { page: ResearchPage }) {
  const archived = page.status === "archived";
  return (
    <ScanDialog page={page}>
      <Button disabled={page.activeScan !== null || archived}>
        <ScanSearchIcon aria-hidden="true" />
        Scan now
      </Button>
    </ScanDialog>
  );
}

/** How far a scan has got, 0 to 100, from its counts; null while listing has no count. */
export function scanPercent(scan: ResearchScanSummary): number | null {
  if (scan.status === "reporting") return 95;
  if (scan.status === "extracting" && scan.counts.picked > 0) {
    return Math.round(
      10 + (80 * (scan.counts.extracted + scan.counts.failed)) / scan.counts.picked,
    );
  }
  return null;
}

/** "Extracting 5 of 8", "Listing", "Writing report". */
export function scanStepText(scan: ResearchScanSummary): string {
  if (scan.status === "extracting" && scan.counts.picked > 0) {
    return `Extracting ${scan.counts.extracted} of ${scan.counts.picked}`;
  }
  return SCAN_STATUS[scan.status].label;
}

/** The task of a scan to show: the running one, else the first still queued. */
function currentTask(tasks: readonly ResearchTask[]): ResearchTask | null {
  return (
    tasks.find((task) => task.status === "running") ??
    tasks.find((task) => isActiveStudioRunStatus(task.status)) ??
    null
  );
}

/**
 * The scan under way, under the header: its step, a progress bar, the Mac its current task runs
 * on (the same chip as a studio run) and Cancel. Kept current by live events and a slow poll.
 */
export function ScanProgress({ page, scan }: { page: ResearchPage; scan: ResearchScanSummary }) {
  const detail = useQuery(researchScanQueryOptions(scan.id));
  const cancel = useCancelScan(page);
  const task = detail.data ? currentTask(detail.data.tasks) : null;
  const percent = scanPercent(scan);
  const kind = scan.kind === "refresh" ? "Refresh" : "Scan";
  return (
    <section
      aria-label={`${kind} of ${pageName(page)}`}
      data-slot="scan-progress"
      className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-card px-(--card-pad) py-2.5 shadow-card"
    >
      <span className="font-medium text-foreground text-sm tabular-nums">
        {kind}: {scanStepText(scan)}
      </span>
      <Progress
        aria-label={`${kind} progress`}
        value={percent ?? undefined}
        className="w-32 max-sm:order-last max-sm:w-full"
        indicatorClassName={percent === null ? "animate-pulse" : undefined}
      />
      {task?.device ? (
        <DeviceChip device={task.device} />
      ) : task?.status === "queued" ? (
        <span className="text-muted-foreground text-xs">Waiting for a studio Mac</span>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        className="ml-auto"
        disabled={cancel.isPending}
        onClick={() =>
          cancel.mutate(scan.id, {
            onSuccess: () => toast.success(`${kind} cancelled`),
            onError: (error) => toast.error(errorMessage(error, "Couldn't cancel the scan.")),
          })
        }
      >
        <ButtonLabel labels={["Cancel", "Cancelling…"]}>
          {cancel.isPending ? "Cancelling…" : "Cancel"}
        </ButtonLabel>
      </Button>
    </section>
  );
}
