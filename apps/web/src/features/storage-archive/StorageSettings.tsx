import type { ArchiveRun } from "@loomcast/contracts";
import { useQuery } from "@tanstack/react-query";
import { LockIcon } from "lucide-react";
import { useMemo, useRef } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { useMe } from "@/features/auth/queries";
import { formatBytes } from "@/features/content-item/media-format";
import type { PageSearch } from "@/lib/page-search";
import { ArchivePolicyForm } from "./ArchivePolicyForm";
import { DatabaseBackups } from "./DatabaseBackups";
import { DriveCard, driveCardState, driveWantsAction } from "./DriveCard";
import { type DriveReturnSearch, useDriveReturn } from "./drive-return";
import { formatCount } from "./format";
import { KeptList } from "./KeptList";
import { archivePreviewQueryOptions, driveStatusQueryOptions, useArchiveLive } from "./queries";
import { RunHistory } from "./RunHistory";
import { ServerStorage } from "./ServerStorage";

function announceFinished(run: ArchiveRun) {
  if (run.errorCount > 0) {
    toast.warning(`Archive run finished with ${formatCount(run.errorCount)} errors`, {
      description: `${formatCount(run.archived)} files moved. See Archive runs.`,
    });
    return;
  }
  toast.success("Archive run finished", {
    description: `${formatCount(run.archived)} files moved, ${formatBytes(run.bytesFreed)} freed.`,
  });
}

/**
 * Settings → Storage & archive (owner only): the Google Drive connection, the archive policy,
 * what the server holds and what the next run moves, past runs, media kept on the server, and
 * the database backups copied to Drive.
 */
export function StorageSettings({
  search,
  clearReturn,
  paging,
}: {
  search: DriveReturnSearch;
  /** Removes `?drive` and `?drive_error` from the address, replacing history. */
  clearReturn: () => void;
  paging: PageSearch;
}) {
  const me = useMe();
  if (me.role !== "owner") {
    return (
      <EmptyState
        icon={LockIcon}
        title="Only the owner can open Storage & archive"
        description="Ask the account owner to change archive settings."
      />
    );
  }
  return <OwnerStorageSettings search={search} clearReturn={clearReturn} paging={paging} />;
}

function OwnerStorageSettings({
  search,
  clearReturn,
  paging,
}: {
  search: DriveReturnSearch;
  clearReturn: () => void;
  paging: PageSearch;
}) {
  useArchiveLive(announceFinished);
  const drive = useQuery(driveStatusQueryOptions());
  const preview = useQuery(archivePreviewQueryOptions());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const connectRef = useRef<HTMLButtonElement>(null);

  const focus = useMemo(
    () => ({
      heading: () => {
        const heading = headingRef.current;
        heading?.focus();
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true;
        heading?.scrollIntoView?.({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
      },
      connect: () => connectRef.current?.focus(),
    }),
    [],
  );
  const { error } = useDriveReturn(search, clearReturn, focus);
  const state = drive.data ? driveCardState(drive.data) : null;
  const driveConnected = state === "connected";

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <DriveCard
        headingRef={headingRef}
        connectRef={connectRef}
        returnError={error}
        nextRunBytes={preview.data ? preview.data.eligible.bytes : null}
      />
      <ArchivePolicyForm driveConnected={driveConnected} primary={!driveWantsAction(state)} />
      <DatabaseBackups />
      <ServerStorage drive={drive.data} driveConnected={driveConnected} />
      <RunHistory paging={paging} />
      <KeptList driveConnected={driveConnected} />
    </div>
  );
}
