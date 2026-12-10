import type {
  ArchivePreview,
  ArchiveRun,
  ArchiveSettings,
  ArchiveStorage,
  DriveStatus,
  Workspace,
} from "@loomcast/contracts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@loomcast/ui/components/alert-dialog";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Progress } from "@loomcast/ui/components/progress";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { StatGroup, StatTile } from "@loomcast/ui/components/stat-tile";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { HardDriveIcon, Loader2Icon, RotateCwIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { formatBytes } from "@/features/content-item/media-format";
import { SettingsCard, TableSkeleton } from "@/features/settings/SettingsCard";
import { Fact, Facts } from "@/features/settings/SettingsSection";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";
import { workspacesQueryOptions } from "@/features/workspaces/queries";
import { errorMessage, isApiError } from "@/lib/api";
import { filesLabel, formatCount, formatDay, nextRunSentence } from "./format";
import {
  archivePreviewQueryOptions,
  archiveSettingsQueryOptions,
  archiveStorageQueryOptions,
  latestRunQueryOptions,
  RUN_POLL_MS,
  useStartRun,
} from "./queries";

const GB = 1_000_000_000;

const KIND_LABELS: Record<string, string> = {
  media: "Media",
  render: "Renders",
  studio: "Studio",
  other: "Everything else",
};

/** How many runs the eligible bytes take under the per-run cap. */
export function runsNeeded(bytes: number, capGb: number): number {
  return Math.max(1, Math.ceil(bytes / (capGb * GB)));
}

/** Announces at most every 10 s, so a screen reader is not flooded by a run's counts. */
function useThrottled(text: string, ms = 10_000): string {
  const [shown, setShown] = useState(text);
  const last = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, last.current + ms - Date.now());
    const timer = setTimeout(() => {
      last.current = Date.now();
      setShown(text);
    }, wait);
    return () => clearTimeout(timer);
  }, [text, ms]);
  return shown;
}

/** The KPI row, the storage card with the next run and "Run now", and storage by workspace. */
export function ServerStorage({
  drive,
  driveConnected,
}: {
  drive: DriveStatus | undefined;
  driveConnected: boolean;
}) {
  const storage = useQuery(archiveStorageQueryOptions());
  const preview = useQuery(archivePreviewQueryOptions());
  const settings = useQuery(archiveSettingsQueryOptions());
  const workspaces = useQuery(workspacesQueryOptions());
  const latest = useQuery({
    ...latestRunQueryOptions(),
    refetchInterval: (query) => (query.state.data?.status === "running" ? RUN_POLL_MS : false),
  });
  const running = latest.data?.status === "running" ? latest.data : null;

  return (
    <>
      <StorageTiles storage={storage.data} failed={storage.isError} />
      <SettingsCard title="Server storage" busy={storage.isPending}>
        {storage.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load server storage"
            error={storage.error}
            onRetry={() => void storage.refetch()}
            retrying={storage.isFetching}
          />
        ) : (
          <>
            <Facts className="max-sm:grid-cols-2">
              {["media", "render", "studio", "other"].map((kind) => {
                const entry = storage.data?.byKind.find((row) => row.kind === kind);
                return (
                  <Fact key={kind} label={KIND_LABELS[kind] ?? kind}>
                    {storage.data ? (
                      <span
                        className="flex flex-col"
                        title={
                          kind === "other"
                            ? "Posters, voice, research and frames. Never archived."
                            : undefined
                        }
                      >
                        <span>{formatBytes(entry?.bytes ?? 0)}</span>
                        <span className="font-normal text-muted-foreground text-xs">
                          {filesLabel(entry?.files ?? 0)}
                        </span>
                      </span>
                    ) : (
                      <Skeleton className="h-3 w-16" />
                    )}
                  </Fact>
                );
              })}
            </Facts>
            <NextRunStrip
              preview={preview}
              settings={settings.data}
              drive={drive}
              driveConnected={driveConnected}
              running={running}
            />
            <WorkspaceTable
              storage={storage.data}
              preview={preview.data}
              previewPending={preview.isPending}
              settings={settings.data}
              workspaces={workspaces.data ?? []}
            />
          </>
        )}
      </SettingsCard>
    </>
  );
}

function StorageTiles({
  storage,
  failed,
}: {
  storage: ArchiveStorage | undefined;
  failed: boolean;
}) {
  const video = storage?.byKind
    .filter((row) => row.kind !== "other")
    .reduce((sum, row) => sum + row.bytes, 0);
  const figure = (value: string | undefined) =>
    failed ? "—" : (value ?? <Skeleton className="h-7 w-24" />);
  const under = (text: string | undefined) => (
    <span className="text-muted-foreground text-sm tnum">
      {failed ? "" : (text ?? <Skeleton className="h-3 w-20" />)}
    </span>
  );
  return (
    <StatGroup aria-label="Server storage figures">
      <StatTile
        label="On this server"
        value={figure(storage ? formatBytes(storage.totals.bytes) : undefined)}
        chart={under(storage ? filesLabel(storage.totals.files) : undefined)}
      />
      <StatTile
        label="Videos on server"
        value={figure(storage && video !== undefined ? formatBytes(video) : undefined)}
        chart={under(
          storage && video !== undefined
            ? `${storage.totals.bytes > 0 ? Math.round((video / storage.totals.bytes) * 100) : 0}% of the total`
            : undefined,
        )}
      />
      <StatTile
        label="In Google Drive"
        value={figure(storage ? formatBytes(storage.archived.bytes) : undefined)}
        chart={under(storage ? filesLabel(storage.archived.files) : undefined)}
      />
      <StatTile
        label="Freed so far"
        value={figure(storage ? formatBytes(storage.freedBytes) : undefined)}
        chart={under(
          storage
            ? storage.firstRunAt
              ? `Since ${formatDay(storage.firstRunAt)}`
              : "No runs yet"
            : undefined,
        )}
      />
    </StatGroup>
  );
}

function NextRunStrip({
  preview,
  settings,
  drive,
  driveConnected,
  running,
}: {
  preview: UseQueryResult<ArchivePreview>;
  settings: ArchiveSettings | undefined;
  drive: DriveStatus | undefined;
  driveConnected: boolean;
  running: ArchiveRun | null;
}) {
  const [dialog, setDialog] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);
  const data = preview.data;
  const now = new Date();
  const schedule =
    settings?.enabled && settings.nextRunAt
      ? nextRunSentence(settings.nextRunAt, now)
      : "Automatic archiving is off.";
  const cap = settings?.maxGbPerRun ?? 5;
  const runnable =
    data !== undefined && data.eligible.files > data.eligible.missing && driveConnected && !running;
  const progress = running?.progress ?? null;
  const progressText =
    running && progress
      ? `Archiving… ${formatCount(progress.done)} of ${formatCount(progress.total)} files`
      : "Archiving…";
  const announced = useThrottled(progressText);

  let body: ReactNode;
  if (running) {
    body = (
      <>
        <p className="flex items-center gap-2 font-medium text-foreground tnum" aria-hidden="true">
          <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" />
          {progressText}
        </p>
        <span className="sr-only">{announced}</span>
        <Progress
          aria-label="Archive run progress"
          value={progress && progress.total > 0 ? (progress.done / progress.total) * 100 : 0}
          className="mt-1"
        />
        <p className="text-sm text-text-2 tnum">
          {formatBytes(progress?.bytesFreed ?? 0)} freed so far
        </p>
      </>
    );
  } else if (preview.isPending) {
    body = (
      <>
        <Skeleton className="h-4 w-72 max-w-full" />
        <Skeleton className="mt-1.5 h-3 w-56 max-w-full" />
      </>
    );
  } else if (preview.isError || !data) {
    body = (
      <>
        <p className="flex items-center gap-2 font-medium text-foreground">
          <StatusDot tone="red" />
          Couldn't work out the next run.
        </p>
        <p className="text-sm text-text-2">{errorMessage(preview.error)}</p>
      </>
    );
  } else if (data.eligible.files === 0) {
    body = (
      <>
        <p className="font-medium text-foreground">Nothing to archive right now.</p>
        <p className="text-sm text-text-2">
          Videos become eligible {data.cutoffDays} days after their last publish. {schedule}
        </p>
      </>
    );
  } else {
    const capped = data.eligible.bytes > cap * GB;
    body = (
      <>
        <p className="font-medium text-foreground tnum">
          Next run would archive {filesLabel(data.eligible.files)},{" "}
          {formatBytes(data.eligible.bytes)}.
        </p>
        <p className="text-sm text-text-2 tnum">
          {capped
            ? `Each run moves up to ${cap} GB, so this takes about ${runsNeeded(data.eligible.bytes, cap)} runs. `
            : ""}
          {schedule}
          {data.eligible.missing > 0
            ? ` ${formatCount(data.eligible.missing)} files are in the records but not on this server. They are skipped.`
            : ""}
          {!driveConnected ? " Connect Google Drive to run it." : ""}
        </p>
      </>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-divider border-t px-(--card-pad) py-4">
      <div
        ref={textRef}
        tabIndex={-1}
        role={running ? "status" : undefined}
        className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5 outline-none"
      >
        {body}
      </div>
      <div className="flex gap-2 max-sm:w-full">
        <Button
          variant="ghost"
          size="sm"
          aria-label="Refresh the preview"
          disabled={preview.isFetching}
          onClick={() => void preview.refetch()}
          className="max-sm:h-(--control-h-lg) max-sm:flex-1"
        >
          <RotateCwIcon aria-hidden="true" />
          <ButtonLabel labels={["Refresh", "Checking…"]}>
            {preview.isFetching && !preview.isPending ? "Checking…" : "Refresh"}
          </ButtonLabel>
        </Button>
        <Button
          variant="outline"
          disabled={!runnable}
          title={data && data.eligible.files === 0 ? "Nothing to archive" : undefined}
          onClick={() => setDialog(true)}
          className="max-sm:h-(--control-h-lg) max-sm:flex-1"
        >
          <ButtonLabel labels={["Run now", "Running…"]}>
            {running ? "Running…" : "Run now"}
          </ButtonLabel>
        </Button>
      </div>
      <RunNowDialog
        open={dialog}
        preview={data}
        settings={settings}
        drive={drive}
        onClose={(started) => {
          setDialog(false);
          if (started) textRef.current?.focus();
        }}
      />
    </div>
  );
}

/** The confirm of "Run now": what moves, where, and that the schedule stays as it is. */
export function RunNowDialog({
  open,
  preview,
  settings,
  drive,
  onClose,
}: {
  open: boolean;
  preview: ArchivePreview | undefined;
  settings: ArchiveSettings | undefined;
  drive: DriveStatus | undefined;
  onClose: (started: boolean) => void;
}) {
  const start = useStartRun();
  const cap = settings?.maxGbPerRun ?? 5;
  const files = preview?.eligible.files ?? 0;
  const bytes = preview?.eligible.bytes ?? 0;
  const capped = bytes > cap * GB;
  const email = drive?.connection?.accountEmail ?? "your";
  const folder = drive?.connection?.rootFolderPath ?? drive?.plannedRootPath ?? "";
  const refusal = start.error
    ? isApiError(start.error, 409) && start.error.code === "run_in_progress"
      ? "A run is already going."
      : isApiError(start.error, 409) && start.error.code === "archive_unavailable"
        ? "Google Drive isn't connected on this environment."
        : errorMessage(start.error, "Couldn't start the run. Try again.")
    : null;
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next || start.isPending) return;
        start.reset();
        onClose(false);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {capped ? `Archive up to ${cap} GB now?` : `Archive ${formatCount(files)} files now?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {formatBytes(bytes)} of video moves to {email}'s Google Drive, into {folder}. Each file
            is checked in Drive, then deleted from this server. Thumbnails and records stay, and you
            can restore any video later.
            {capped ? ` This run moves up to ${cap} GB. The rest goes in later runs.` : ""}
            {settings?.enabled ? "" : " Automatic archiving stays off."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {refusal ? (
          <p
            role="alert"
            className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
          >
            {refusal}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>Cancel</AlertDialogCancel>
          <Button
            disabled={start.isPending}
            onClick={() =>
              start.mutate(undefined, {
                onSuccess: () => {
                  onClose(true);
                  toast.success("Archive run started", {
                    description: "You can leave this page. It keeps going.",
                  });
                },
              })
            }
          >
            <ButtonLabel labels={["Run now", "Starting…"]}>
              {start.isPending ? "Starting…" : "Run now"}
            </ButtonLabel>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function WorkspaceTable({
  storage,
  preview,
  previewPending,
  settings,
  workspaces,
}: {
  storage: ArchiveStorage | undefined;
  preview: ArchivePreview | undefined;
  previewPending: boolean;
  settings: ArchiveSettings | undefined;
  workspaces: readonly Workspace[];
}) {
  if (!storage) return <TableSkeleton columns={["w-16", "w-20", "w-16", "w-16"]} />;
  const rows = storage.byWorkspace
    .filter((row) => row.bytes > 0 || row.archivedBytes > 0 || row.keptBytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
  if (rows.length === 0) {
    return (
      <EmptyState
        size="compact"
        icon={HardDriveIcon}
        title="No files on this server yet"
        description="Storage appears here once a workspace has media."
      />
    );
  }
  const next = (workspaceId: string) =>
    preview?.byWorkspace.find((row) => row.workspaceId === workspaceId);
  const sum = (pick: (row: (typeof rows)[number]) => number) =>
    rows.reduce((total, row) => total + pick(row), 0);
  const nextFiles = preview?.eligible.files ?? 0;
  return (
    <Table aria-label="Storage by workspace" className="table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Workspace</TableHead>
          <TableHead className="w-24 text-right">On server</TableHead>
          <TableHead className="hidden w-32 text-right sm:table-cell">Next run</TableHead>
          <TableHead className="hidden w-24 text-right md:table-cell">Kept</TableHead>
          <TableHead className="w-24 text-right">In Drive</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const workspace = workspaces.find((entry) => entry.id === row.workspaceId);
          const excluded =
            settings?.workspaceIds !== null &&
            settings?.workspaceIds !== undefined &&
            !settings.workspaceIds.includes(row.workspaceId);
          const upcoming = next(row.workspaceId);
          return (
            <TableRow key={row.workspaceId}>
              <TableCell>
                <span className="flex min-w-0 items-center gap-2">
                  {workspace ? <WorkspaceAvatar workspace={workspace} /> : null}
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate" title={workspace?.name}>
                      {workspace?.name ?? "Workspace"}
                    </span>
                    {excluded ? (
                      <span className="text-muted-foreground text-xs">
                        Not in the archive policy
                      </span>
                    ) : null}
                  </span>
                </span>
              </TableCell>
              <TableCell className="text-right tnum">{formatBytes(row.bytes)}</TableCell>
              <TableCell className="hidden text-right tnum sm:table-cell">
                {previewPending ? (
                  <Skeleton className="ml-auto h-3 w-16" />
                ) : upcoming ? (
                  `${formatCount(upcoming.files)} · ${formatBytes(upcoming.bytes)}`
                ) : (
                  "—"
                )}
              </TableCell>
              <TableCell className="hidden text-right tnum md:table-cell">
                {row.keptBytes > 0 ? formatBytes(row.keptBytes) : "—"}
              </TableCell>
              <TableCell className="text-right tnum">{formatBytes(row.archivedBytes)}</TableCell>
            </TableRow>
          );
        })}
        <TableRow className="font-medium hover:bg-transparent">
          <TableCell>Total</TableCell>
          <TableCell className="text-right tnum">{formatBytes(sum((row) => row.bytes))}</TableCell>
          <TableCell className="hidden text-right tnum sm:table-cell">
            {preview ? `${formatCount(nextFiles)} · ${formatBytes(preview.eligible.bytes)}` : "—"}
          </TableCell>
          <TableCell className="hidden text-right tnum md:table-cell">
            {formatBytes(sum((row) => row.keptBytes))}
          </TableCell>
          <TableCell className="text-right tnum">
            {formatBytes(sum((row) => row.archivedBytes))}
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}
