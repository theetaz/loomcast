import type { ArchiveUnavailableReason, AssetArchive } from "@loomcast/contracts";
import {
  type AssetArchiveRow,
  assetArchives,
  type DriveConnectionRow,
  driveConnections,
} from "@loomcast/db";
import { eq, inArray } from "drizzle-orm";
import type { Executor } from "../../lib/db";

// The `archive` part of an asset's detail: its Drive copy, whether this environment can reach it,
// and how a restore is going. Read without the vault: only the connection's origin and status
// matter here.

/** Why an archive made on `origin` cannot be reached through `connection` (this environment's). */
export function unavailableReasonOf(
  origin: string,
  environmentOrigin: string,
  connection: Pick<DriveConnectionRow, "status"> | null,
): ArchiveUnavailableReason | null {
  if (origin !== environmentOrigin) {
    return "other_environment";
  }
  if (connection === null || connection.status === "disconnected") {
    return "not_connected";
  }
  return connection.status === "error" ? "connection_error" : null;
}

export function toAssetArchive(
  row: AssetArchiveRow,
  options: { reason: ArchiveUnavailableReason | null; owner: boolean },
): AssetArchive {
  const deleted = row.driveDeletedAt !== null;
  return {
    archivedAt: row.archivedAt.toISOString(),
    bytes: row.bytes,
    origin: row.origin,
    thumbnailAssetId: row.thumbnailAssetId,
    available: options.reason === null && !deleted,
    unavailableReason: options.reason,
    drivePath: options.owner ? row.drivePath : null,
    driveFileId: options.owner && !deleted ? row.driveFileId : null,
    restoredAt: row.restoredAt?.toISOString() ?? null,
    discardedAt: row.discardedAt?.toISOString() ?? null,
    driveDeletedAt: row.driveDeletedAt?.toISOString() ?? null,
    restore:
      row.restoreStatus === null
        ? null
        : {
            state: row.restoreStatus,
            bytesDone: row.restoreBytesDone,
            error: row.restoreError,
          },
  };
}

/** The archive parts of `assetIds` that have one, by asset id. */
export async function archivesOf(
  executor: Executor,
  assetIds: readonly string[],
  options: { origin: string; owner: boolean },
): Promise<Map<string, AssetArchive>> {
  const result = new Map<string, AssetArchive>();
  if (assetIds.length === 0) {
    return result;
  }
  const rows = await executor
    .select()
    .from(assetArchives)
    .where(inArray(assetArchives.assetId, [...assetIds]));
  if (rows.length === 0) {
    return result;
  }
  const [connection] = await executor
    .select({ status: driveConnections.status })
    .from(driveConnections)
    .where(eq(driveConnections.origin, options.origin))
    .limit(1);
  for (const row of rows) {
    result.set(
      row.assetId,
      toAssetArchive(row, {
        reason: unavailableReasonOf(row.origin, options.origin, connection ?? null),
        owner: options.owner,
      }),
    );
  }
  return result;
}
