import type { DriveStatus } from "@loomcast/contracts";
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
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { ExternalLinkIcon, HardDriveIcon } from "lucide-react";
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { formatBytes } from "@/features/content-item/media-format";
import { Fact, Facts, IconTile } from "@/features/settings/SettingsSection";
import { errorMessage } from "@/lib/api";
import { driveErrorCopy, startDriveConnect } from "./drive-return";
import { formatCount } from "./format";
import { driveStatusQueryOptions, useDisconnectDrive } from "./queries";

/** The runbook for setting up the Google client. */
export const SETUP_GUIDE_URL =
  "https://github.com/theetaz/loomcast/blob/main/docs/runbooks/google-drive-archive.md";

/** If the page is still here this long after Connect, the navigation was blocked. */
const CONNECT_STUCK_MS = 8_000;

export type DriveCardState =
  | "not_configured"
  | "not_connected"
  | "other_environment"
  | "connected"
  | "error";

/** Which state the card shows for a loaded status. */
export function driveCardState(status: DriveStatus): DriveCardState {
  if (!status.configured) return "not_configured";
  const connection = status.connection;
  if (connection === null || connection.status === "disconnected") {
    return status.otherEnvironments.length > 0 ? "other_environment" : "not_connected";
  }
  return connection.status === "error" ? "error" : "connected";
}

/** Whether a connection error means reconnecting (amber) rather than Google failing (red). */
export function needsReconnect(status: DriveStatus): boolean {
  const code = status.connection?.lastError?.code;
  return code === "invalid_grant" || code === "token_revoked";
}

/** The Drive card's primary action is the page's one default button in these states. */
export function driveWantsAction(state: DriveCardState | null): boolean {
  return state === "not_connected" || state === "other_environment" || state === "error";
}

function otherEnvironmentsLabel(status: DriveStatus): string {
  const [first, ...rest] = status.otherEnvironments;
  if (first === undefined) return "";
  return rest.length > 0 ? `${first.origin} and ${rest.length} more` : first.origin;
}

/** Free bytes, or null without a limit. */
function freeBytes(quota: NonNullable<DriveStatus["quota"]>): number | null {
  return quota.limitBytes === null ? null : Math.max(0, quota.limitBytes - quota.usageBytes);
}

/**
 * The Google Drive card of Settings → Storage & archive: this environment's connection, its
 * folder and Drive storage, with Connect, Reconnect and Disconnect.
 */
export function DriveCard({
  headingRef,
  connectRef,
  returnError,
  nextRunBytes,
}: {
  headingRef: Ref<HTMLHeadingElement>;
  connectRef: Ref<HTMLButtonElement>;
  /** `?drive_error` of the last return from Google, kept until the next attempt. */
  returnError: string | null;
  /** What the next run needs in Drive, from the preview; null while unknown. */
  nextRunBytes: number | null;
}) {
  const headingId = useId();
  const query = useQuery(driveStatusQueryOptions());
  const status = query.data;
  const state = status ? driveCardState(status) : null;
  const [connecting, setConnecting] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const stuck = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (stuck.current) clearTimeout(stuck.current);
  });

  const connect = () => {
    setConnecting(true);
    startDriveConnect();
    stuck.current = setTimeout(() => {
      setConnecting(false);
      toast.error("Couldn't open Google", { description: "Check your connection and try again." });
    }, CONNECT_STUCK_MS);
  };

  const connectLabel = state === "error" ? "Reconnect" : "Connect Google Drive";
  const showConnect =
    state === "not_connected" || state === "other_environment" || state === "error";
  const showDisconnect = state === "connected" || state === "error";

  let tone: StatusTone | null = null;
  let line = "";
  let second: ReactNode = null;
  if (status && state) {
    const connection = status.connection;
    switch (state) {
      case "not_configured":
        tone = "gray";
        line = "Not configured on this server.";
        second = (
          <>
            Add a Google client ID and secret to the server, then reload this page.{" "}
            <a
              href={SETUP_GUIDE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-2"
            >
              Setup guide
            </a>
          </>
        );
        break;
      case "not_connected":
        tone = "gray";
        line = "Not connected.";
        second =
          connection && status.archived.files > 0
            ? `Last connected as ${connection.accountEmail}. Connect the same Google account to reach ${formatCount(status.archived.files)} archived files.`
            : "Loomcast only sees the files it creates in your Drive.";
        break;
      case "other_environment":
        tone = "amber";
        line = `Connected on another environment (${otherEnvironmentsLabel(status)}). Not used here.`;
        second = `This database is a copy. Connect Google Drive here to archive from ${status.origin}; files go to ${status.plannedRootPath}.`;
        break;
      case "connected":
        tone = "green";
        line = `Connected as ${connection?.accountEmail ?? ""}.`;
        break;
      case "error": {
        const reconnect = needsReconnect(status);
        tone = reconnect ? "amber" : "red";
        line = reconnect ? "Google Drive needs reconnecting." : "Google Drive isn't responding.";
        const error = connection?.lastError;
        second = (
          <>
            {error ? (
              <span className="line-clamp-2">
                <span className="mr-1.5 font-mono text-xs">{error.code}</span>
                {error.message}
              </span>
            ) : null}
            {connection?.lastOkAt ? (
              <span className="block">
                Last worked <RelativeTime value={connection.lastOkAt} format="relative" />.
              </span>
            ) : null}
          </>
        );
        break;
      }
    }
  }
  const returnCopy =
    returnError !== null
      ? driveErrorCopy(returnError, {
          plannedRootPath: status?.plannedRootPath,
          origin: status?.origin,
          previousEmail: status?.connection?.accountEmail ?? null,
        })
      : null;

  const connection = status?.connection ?? null;
  const usable = state === "connected" || state === "error";
  const folderKnown = usable && connection !== null;

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={query.isPending || undefined}
      className="flex flex-col overflow-hidden rounded-xl bg-card shadow-card"
    >
      <div className="flex flex-wrap items-center gap-4 p-(--card-pad)">
        <IconTile icon={HardDriveIcon} />
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
          <h2
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            className="text-heading text-foreground outline-none"
          >
            Google Drive
          </h2>
          {query.isPending ? (
            <Skeleton className="h-4 w-56" />
          ) : status && tone ? (
            <>
              <p className="flex items-center gap-2 text-sm text-text-2">
                <StatusDot tone={tone} />
                <span className="min-w-0">{line}</span>
              </p>
              {second ? <p className="text-sm text-text-2">{second}</p> : null}
              {returnCopy ? (
                <p className="flex items-center gap-2 text-sm text-text-2">
                  <StatusDot tone="red" />
                  <span className="min-w-0">
                    {returnCopy.description}
                    {returnCopy.showCode ? (
                      <span className="ml-1.5 font-mono text-xs">{returnError}</span>
                    ) : null}
                  </span>
                </p>
              ) : null}
            </>
          ) : null}
        </div>
        {query.isPending ? (
          <Skeleton className="h-(--control-h) w-28" />
        ) : showConnect || showDisconnect ? (
          <div className="flex gap-2 max-sm:w-full">
            {showConnect ? (
              <Button
                ref={connectRef}
                className="max-sm:h-(--control-h-lg) max-sm:flex-1"
                disabled={connecting}
                onClick={connect}
              >
                <ButtonLabel labels={[connectLabel, "Opening Google…"]}>
                  {connecting ? "Opening Google…" : connectLabel}
                </ButtonLabel>
              </Button>
            ) : null}
            {showDisconnect ? (
              <Button
                variant="outline"
                className="max-sm:h-(--control-h-lg) max-sm:flex-1"
                disabled={connecting}
                onClick={() => setDisconnectOpen(true)}
              >
                Disconnect
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {query.isError ? (
        <ErrorState
          size="compact"
          title="Couldn't load the Google Drive status"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : query.isPending ? (
        <DriveCardSkeleton />
      ) : status ? (
        <>
          <Facts className="max-sm:grid-cols-2">
            <Fact label="Account">
              <span title={folderKnown ? connection.accountEmail : undefined}>
                {folderKnown ? connection.accountEmail : "—"}
              </span>
            </Fact>
            <Fact label="This environment">
              <span className="font-mono text-mono">{status.origin}</span>
            </Fact>
            <Fact label={folderKnown ? "Folder" : "Folder (created on connect)"}>
              <span className="inline-flex min-w-0 items-center gap-2">
                <span
                  className="truncate font-mono text-mono"
                  title={folderKnown ? connection.rootFolderPath : status.plannedRootPath}
                >
                  {folderKnown ? connection.rootFolderPath : status.plannedRootPath}
                </span>
                {folderKnown ? (
                  <a
                    href={`https://drive.google.com/drive/folders/${connection.rootFolderId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open the archive folder in Google Drive (opens in a new tab)"
                    className="inline-flex shrink-0 items-center gap-1 text-foreground text-xs underline-offset-2 hover:underline"
                  >
                    Open in Drive
                    <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
                  </a>
                ) : null}
              </span>
            </Fact>
            <Fact label="Last checked">
              {folderKnown && connection.lastOkAt ? (
                <RelativeTime value={connection.lastOkAt} format="relative" />
              ) : (
                "—"
              )}
            </Fact>
          </Facts>
          {usable ? (
            <QuotaRow
              status={status}
              nextRunBytes={nextRunBytes}
              onRetry={() => void query.refetch()}
            />
          ) : null}
        </>
      ) : null}

      <DisconnectDriveDialog
        open={disconnectOpen}
        status={status ?? null}
        onClose={(done) => {
          setDisconnectOpen(false);
          if (done) {
            const heading = document.getElementById(headingId);
            heading?.focus();
          }
        }}
      />
    </section>
  );
}

function DriveCardSkeleton() {
  return (
    <div aria-hidden="true">
      <div className="grid grid-cols-2 gap-px border-divider border-t sm:grid-cols-4">
        {["a", "b", "c", "d"].map((key) => (
          <div key={key} className="flex flex-col gap-2 px-(--card-pad) py-3">
            <Skeleton className="h-2.5 w-16" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-4 border-divider border-t px-(--card-pad) py-3">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-1.5 flex-1" />
      </div>
    </div>
  );
}

function QuotaRow({
  status,
  nextRunBytes,
  onRetry,
}: {
  status: DriveStatus;
  nextRunBytes: number | null;
  onRetry: () => void;
}) {
  const quota = status.quota;
  if (quota === null) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-divider border-t px-(--card-pad) py-3">
        <span className="w-28 text-muted-foreground text-xs">Drive storage</span>
        <span className="text-sm text-text-2">Couldn't read Drive storage.</span>
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  }
  const free = freeBytes(quota);
  const limit = quota.limitBytes;
  const tight =
    free !== null &&
    limit !== null &&
    ((nextRunBytes !== null && free < nextRunBytes) || free < limit * 0.05);
  const notEnough = free !== null && nextRunBytes !== null && nextRunBytes > free;
  const used = formatBytes(quota.usageBytes);
  return (
    <div className="flex flex-col gap-2 border-divider border-t px-(--card-pad) py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="w-28 text-muted-foreground text-xs">Drive storage</span>
        {limit === null ? (
          <span className="text-sm tnum">{used} used · no storage limit</span>
        ) : (
          <>
            <Progress
              className="h-1.5 min-w-40 flex-1"
              value={Math.min(100, (quota.usageBytes / Math.max(1, limit)) * 100)}
              aria-label="Google Drive storage used"
              aria-valuetext={`${used} of ${formatBytes(limit)} used`}
              indicatorClassName={cn(
                free === 0 ? "bg-status-red" : tight ? "bg-status-amber" : undefined,
              )}
            />
            <span className="text-sm tnum">
              {used} of {formatBytes(limit)} used · {formatBytes(free ?? 0)} free
            </span>
          </>
        )}
      </div>
      {notEnough && nextRunBytes !== null ? (
        <p className="flex items-center gap-2 text-sm text-text-2">
          <StatusDot tone="amber" />
          Not enough free space in Drive for the next run: it needs {formatBytes(nextRunBytes)}, and{" "}
          {formatBytes(free ?? 0)} is free.
        </p>
      ) : null}
    </div>
  );
}

/** Confirms disconnecting Google Drive; archived files stay in Drive. */
export function DisconnectDriveDialog({
  open,
  status,
  onClose,
}: {
  open: boolean;
  status: DriveStatus | null;
  onClose: (done: boolean) => void;
}) {
  const disconnect = useDisconnectDrive();
  const email = status?.connection?.accountEmail ?? "your Google account";
  const archived = status?.archived ?? { files: 0, bytes: 0 };

  const confirm = () => {
    if (disconnect.isPending) return;
    disconnect.mutate(undefined, {
      onSuccess: () => {
        onClose(true);
        toast.success(
          "Google Drive disconnected",
          archived.files > 0 ? { description: "Archived files stay in your Drive." } : undefined,
        );
      },
    });
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next || disconnect.isPending) return;
        disconnect.reset();
        onClose(false);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect Google Drive?</AlertDialogTitle>
          <AlertDialogDescription>
            {archived.files > 0
              ? `Loomcast deletes its access to ${email}. The ${formatCount(archived.files)} archived files (${formatBytes(archived.bytes)}) stay in your Drive, but can't be downloaded or restored from Loomcast until you connect the same Google account again. Automatic archiving stops.`
              : `Loomcast deletes its access to ${email}. Nothing has been archived yet, so nothing else changes.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {disconnect.error ? (
          <p
            role="alert"
            className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
          >
            {errorMessage(disconnect.error, "Couldn't disconnect Google Drive. Try again.")}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={confirm} disabled={disconnect.isPending}>
            <ButtonLabel labels={["Disconnect", "Disconnecting…"]}>
              {disconnect.isPending ? "Disconnecting…" : "Disconnect"}
            </ButtonLabel>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
