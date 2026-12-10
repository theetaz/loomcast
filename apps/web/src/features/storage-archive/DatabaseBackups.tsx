import type { DriveBackupStatus } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Label } from "@loomcast/ui/components/label";
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Switch } from "@loomcast/ui/components/switch";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { toast } from "sonner";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { formatBytes } from "@/features/content-item/media-format";
import { errorMessage } from "@/lib/api";
import { formatCount } from "./format";
import { driveBackupsQueryOptions, useCopyBackupsNow, useSetDriveBackups } from "./queries";

/** The status line under the switch: a dot and words, by state. */
export function backupsLine(status: DriveBackupStatus): { tone: StatusTone; text: string } {
  switch (status.state) {
    case "not_configured":
      return {
        tone: "gray",
        text: "This server doesn't hand encrypted backups over yet. The owner runbook says how to set it up.",
      };
    case "off":
      return { tone: "gray", text: "Off. Backups stay on the server only." };
    case "disconnected":
      return {
        tone: "amber",
        text: "Copying is on, but Google Drive isn't connected here. Backups wait until it is.",
      };
    case "waiting":
      return { tone: "violet", text: "The newest backup is copied at the next hourly check." };
    case "failing":
      return {
        tone: "red",
        text:
          status.lastError?.message ?? "The last copy failed. The next hourly check tries again.",
      };
    default:
      return { tone: "green", text: "The newest backup is in Google Drive." };
  }
}

/** `14 daily · 8 weekly`. */
export function inDriveLabel(status: DriveBackupStatus): string {
  const { daily, weekly } = status.inDrive;
  return `${formatCount(daily)} daily · ${formatCount(weekly)} weekly`;
}

/**
 * The Database backups card: copying the nightly database backups, encrypted on the server with
 * the owner's age key, to Google Drive, and how far that got.
 */
export function DatabaseBackups() {
  const id = useId();
  const query = useQuery(driveBackupsQueryOptions());
  const setEnabled = useSetDriveBackups();
  const copyNow = useCopyBackupsNow();

  if (query.isPending) {
    return (
      <SectionCard title="Database backups" aria-busy>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
      </SectionCard>
    );
  }
  if (query.isError) {
    return (
      <SectionCard title="Database backups">
        <ErrorState
          size="compact"
          title="Couldn't load the database backups"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </SectionCard>
    );
  }

  const status = query.data;
  const line = backupsLine(status);
  const locked = !status.enabled && status.state === "not_configured";
  const canCopy = status.enabled && status.state !== "disconnected";
  const hintId = `${id}-hint`;
  const { daily, weekly } = status.retention;

  const toggle = (checked: boolean) => {
    setEnabled.mutate(checked, {
      onSuccess: (next) => {
        toast.success(next.enabled ? "Database backups will be copied" : "Copying turned off", {
          description: next.enabled
            ? "New backups go to Google Drive within the hour."
            : "Copies already in Google Drive stay there.",
        });
      },
      onError: (error) => {
        toast.error("Couldn't change database backups", { description: errorMessage(error) });
      },
    });
  };

  const copy = () => {
    copyNow.mutate(undefined, {
      onSuccess: () => toast.success("Copying database backups to Google Drive"),
      onError: (error) => {
        toast.error("Couldn't copy the backups", { description: errorMessage(error) });
      },
    });
  };

  return (
    <SectionCard
      title="Database backups"
      note={status.enabled ? "On" : "Off"}
      action={
        canCopy ? (
          <Button variant="outline" size="sm" disabled={copyNow.isPending} onClick={copy}>
            <ButtonLabel labels={["Copy now", "Starting…"]}>
              {copyNow.isPending ? "Starting…" : "Copy now"}
            </ButtonLabel>
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex items-start gap-3">
          <Switch
            id={`${id}-enabled`}
            checked={status.enabled}
            disabled={locked || setEnabled.isPending}
            aria-describedby={hintId}
            onCheckedChange={toggle}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${id}-enabled`}>Copy nightly backups to Google Drive</Label>
            <p id={hintId} className="text-sm text-text-2">
              Each backup is encrypted on the server with your age key before it leaves, so only
              your private key can open it. Drive keeps the newest {daily} daily and {weekly} weekly
              backups.
            </p>
            <p className="flex items-start gap-2 text-sm text-text-2" role="status">
              <StatusDot tone={line.tone} className="mt-1.5 shrink-0" />
              <span className="min-w-0 break-words">{line.text}</span>
            </p>
          </div>
        </div>

        {status.state === "not_configured" ? null : (
          <dl className="grid grid-cols-1 gap-x-(--grid-gap) gap-y-4 sm:grid-cols-3">
            <Fact label="Last copied">
              {status.lastCopy ? (
                <>
                  <RelativeTime value={status.lastCopy.uploadedAt} format="relative" />
                  <span className="block truncate text-muted-foreground text-xs">
                    {status.lastCopy.name}
                  </span>
                </>
              ) : (
                "Not yet"
              )}
            </Fact>
            <Fact label="In Google Drive">
              {inDriveLabel(status)}
              <span className="block text-muted-foreground text-xs">
                {formatBytes(status.inDrive.bytes)}
                {status.folderPath ? ` · ${status.folderPath}` : ""}
              </span>
            </Fact>
            <Fact label="Newest on the server">
              {status.newestOnServer ? (
                <>
                  <RelativeTime value={status.newestOnServer.backedUpAt} format="relative" />
                  <span className="block text-muted-foreground text-xs">
                    {formatBytes(status.newestOnServer.bytes)} encrypted
                  </span>
                </>
              ) : (
                "None yet"
              )}
            </Fact>
          </dl>
        )}
      </div>
    </SectionCard>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}
