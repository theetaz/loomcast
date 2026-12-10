import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  DRIVE_BACKUP_FOLDER,
  DRIVE_BACKUP_KINDS,
  DRIVE_BACKUP_NAME_RE,
  DRIVE_BACKUP_RETENTION,
  type DriveBackupKind,
  type DriveBackupManifest,
  type DriveBackupManifestFile,
  DriveBackupManifestSchema,
  type DriveBackupState,
  type DriveBackupStatus,
  type DriveLastError,
} from "@loomcast/contracts";
import {
  archiveSettings,
  type Database,
  type DriveBackupUploadRow,
  driveBackupFailures,
  driveBackupUploads,
  driveFolders,
} from "@loomcast/db";
import { and, desc, eq } from "drizzle-orm";
import { audit } from "../../lib/audit";
import type { Clock } from "../../lib/clock";
import { transaction } from "../../lib/db";
import { HttpError, validationFailed } from "../../lib/errors";
import type { Logger } from "../../lib/logger";
import type { DriveConnections, UsableConnection } from "./connection";
import { DriveApiError, type DriveClient } from "./drive-client";

// Copies of the database backups in the owner's Google Drive.
//
// The backup service encrypts each backup with the owner's age key and hands the encrypted file
// over in BACKUP_DIR/drive/, listed in `index.json`. Nothing else in BACKUP_DIR is readable by
// the api, so it never sees an unencrypted backup. The hourly `archive.backups` task copies new
// files to `<root>/database/daily/` (and `weekly/`), keeps a copy only once Drive reports the same
// MD5 and size as the bytes read, and deletes copies past the retention, each after checking the
// file sits inside this environment's folder.

/** The hand-over directory inside BACKUP_DIR. */
export const DRIVE_HANDOVER_DIR = "drive";
export const DRIVE_HANDOVER_INDEX = "index.json";

const BACKUP_MIME = "application/octet-stream";

/**
 * A handed-over backup still missing from Drive this long after it was taken raises an alert:
 * with BACKUP_KEEP_LOCAL=false the server keeps no other copy.
 */
export const DRIVE_BACKUP_LATE_MS = 3 * 60 * 60_000;

/** A copy step that failed, with words for the owner. */
export class BackupCopyError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "BackupCopyError";
  }
}

type ManifestRead =
  | { kind: "none" }
  | { kind: "ok"; manifest: DriveBackupManifest }
  | { kind: "unreadable"; message: string };

export interface DriveBackupsDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
  connections: DriveConnections;
  client: DriveClient;
  /** The backup service's directory (`BACKUP_DIR`), or null when the server has none. */
  backupDir: string | null;
  /** Deletes a Drive file after checking it sits in this environment's folder. */
  deleteDriveFile(connection: UsableConnection, fileId: string): Promise<void>;
  chunkBytes?: number;
}

export interface SyncOutcome {
  /** Why nothing was copied, when nothing was tried. */
  skipped: "not_configured" | "off" | "disconnected" | null;
  uploaded: number;
  deleted: number;
  error: DriveLastError | null;
}

export type DriveBackups = ReturnType<typeof createDriveBackups>;

export function createDriveBackups(deps: DriveBackupsDeps) {
  const { db, clock, connections, client } = deps;
  const log = deps.logger.child({ part: "backups" });
  const { origin } = connections.environment;
  const handover = deps.backupDir === null ? null : join(deps.backupDir, DRIVE_HANDOVER_DIR);
  /** One copy at a time in this process ("Copy now" next to the hourly check). */
  let running: Promise<SyncOutcome> | null = null;

  async function readManifest(): Promise<ManifestRead> {
    if (handover === null) {
      return { kind: "none" };
    }
    let text: string;
    try {
      text = await readFile(join(handover, DRIVE_HANDOVER_INDEX), "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        return { kind: "none" };
      }
      return { kind: "unreadable", message: `The hand-over list can't be read (${code}).` };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { kind: "unreadable", message: "The hand-over list is not valid JSON." };
    }
    const parsed = DriveBackupManifestSchema.safeParse(raw);
    if (!parsed.success) {
      return { kind: "unreadable", message: "The hand-over list has an unexpected shape." };
    }
    return { kind: "ok", manifest: parsed.data };
  }

  async function enabled(): Promise<boolean> {
    const [row] = await db
      .select({ backupsEnabled: archiveSettings.backupsEnabled })
      .from(archiveSettings)
      .where(eq(archiveSettings.id, 1));
    return row?.backupsEnabled ?? false;
  }

  async function uploadedRows(kind?: DriveBackupKind): Promise<DriveBackupUploadRow[]> {
    return db
      .select()
      .from(driveBackupUploads)
      .where(
        and(
          eq(driveBackupUploads.origin, origin),
          kind === undefined ? undefined : eq(driveBackupUploads.kind, kind),
        ),
      )
      .orderBy(desc(driveBackupUploads.backedUpAt));
  }

  async function lastFailure(): Promise<DriveLastError | null> {
    const [row] = await db
      .select()
      .from(driveBackupFailures)
      .where(eq(driveBackupFailures.origin, origin));
    return row?.error ?? null;
  }

  async function recordFailure(code: string, message: string): Promise<DriveLastError> {
    const error: DriveLastError = {
      code: code.slice(0, 64),
      message: message.slice(0, 500),
      at: clock.now().toISOString(),
    };
    await db
      .insert(driveBackupFailures)
      .values({ origin, error })
      .onConflictDoUpdate({ target: driveBackupFailures.origin, set: { error } });
    return error;
  }

  /** The SHA-256 and size of a handed-over file, read from disk. */
  async function fileDigest(path: string): Promise<{ sha256: string; bytes: number }> {
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of createReadStream(path)) {
      hash.update(chunk as Buffer);
      bytes += (chunk as Buffer).length;
    }
    return { sha256: hash.digest("hex"), bytes };
  }

  async function copyOne(
    connection: UsableConnection,
    entry: DriveBackupManifestFile,
    kind: DriveBackupKind,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    // The schema already refuses other names; checked again because the name becomes a path.
    if (handover === null || !DRIVE_BACKUP_NAME_RE.test(entry.file)) {
      throw new BackupCopyError("backup_invalid", `${entry.file} is not an encrypted backup.`);
    }
    const path = join(handover, entry.file);
    let size: number;
    try {
      size = (await stat(path)).size;
    } catch {
      throw new BackupCopyError(
        "backup_missing",
        `${entry.file} is listed but not on the server any more.`,
      );
    }
    const digest = size === entry.bytes ? await fileDigest(path) : null;
    if (digest === null || digest.bytes !== entry.bytes || digest.sha256 !== entry.sha256) {
      throw new BackupCopyError(
        "checksum_mismatch",
        `${entry.file} on the server doesn't match its listed checksum, so it wasn't copied.`,
      );
    }

    const folders = [DRIVE_BACKUP_FOLDER, kind];
    const attempt = async () => {
      const parent = await connections.ensureFolder(connection, folders);
      // A fresh stream for every try: a refused token starts the upload over.
      return connection.withToken(async (token) => {
        const stream = createReadStream(path);
        try {
          return await client.upload(token, {
            name: entry.file,
            parentId: parent,
            mime: BACKUP_MIME,
            size: entry.bytes,
            stream,
            ...(deps.chunkBytes === undefined ? {} : { chunkBytes: deps.chunkBytes }),
            ...(signal === undefined ? {} : { signal }),
          });
        } finally {
          stream.destroy();
        }
      });
    };
    let uploaded: Awaited<ReturnType<typeof attempt>>;
    try {
      uploaded = await attempt();
    } catch (error) {
      if (!(error instanceof DriveApiError) || error.code !== "not_found") {
        throw error;
      }
      // A cached folder was deleted in Drive: forget the folders and try once more.
      await db.delete(driveFolders).where(eq(driveFolders.connectionId, connection.row.id));
      connections.forget(connection.row.id);
      uploaded = await attempt();
    }

    const file = await connection.withToken((token) => client.getFile(token, uploaded.id));
    const matches =
      file !== null &&
      file.md5Checksum === uploaded.md5 &&
      file.size === entry.bytes &&
      uploaded.bytes === entry.bytes;
    if (!matches) {
      await deps.deleteDriveFile(connection, uploaded.id).catch((error: unknown) => {
        log.error({ err: error, file: entry.file }, "could not delete a mismatched backup copy");
      });
      throw new BackupCopyError(
        "md5_mismatch",
        `The copy of ${entry.file} in Drive didn't match, so it will be copied again.`,
      );
    }

    const drivePath = `${connection.row.rootFolderPath.replace(/\/+$/, "")}/${folders.join("/")}/${entry.file}`;
    const [row] = await db
      .insert(driveBackupUploads)
      .values({
        origin,
        connectionId: connection.row.id,
        kind,
        name: entry.file,
        backedUpAt: new Date(entry.at),
        bytes: entry.bytes,
        sha256: entry.sha256,
        md5: uploaded.md5,
        driveFileId: uploaded.id,
        drivePath,
        uploadedAt: clock.now(),
      })
      .onConflictDoNothing()
      .returning({ id: driveBackupUploads.id });
    if (row === undefined) {
      // Another copy of the same backup finished first: keep that one.
      await deps.deleteDriveFile(connection, uploaded.id).catch((error: unknown) => {
        log.warn({ err: error, file: entry.file }, "could not delete a duplicate backup copy");
      });
      return;
    }
    log.info({ file: entry.file, kind, bytes: entry.bytes }, "database backup copied to Drive");
  }

  /** Deletes copies of `kind` past the retention, newest kept. Returns how many it deleted. */
  async function rotate(connection: UsableConnection, kind: DriveBackupKind): Promise<number> {
    const live = (await uploadedRows(kind)).filter((row) => row.driveDeletedAt === null);
    let deleted = 0;
    for (const row of live.slice(DRIVE_BACKUP_RETENTION[kind])) {
      try {
        await deps.deleteDriveFile(connection, row.driveFileId);
      } catch (error) {
        if (!(error instanceof HttpError) || error.code !== "outside_root") {
          throw error;
        }
        // Moved out of Loomcast's folder by hand: leave it there and stop tracking it.
        log.warn(
          { file: row.name, kind },
          "a backup copy was moved out of the folder; left in Drive",
        );
      }
      await db
        .update(driveBackupUploads)
        .set({ driveDeletedAt: clock.now() })
        .where(eq(driveBackupUploads.id, row.id));
      deleted += 1;
    }
    return deleted;
  }

  async function syncNow(signal: AbortSignal | undefined): Promise<SyncOutcome> {
    const outcome: SyncOutcome = { skipped: null, uploaded: 0, deleted: 0, error: null };
    if (!(await enabled())) {
      return { ...outcome, skipped: "off" };
    }
    const read = await readManifest();
    if (read.kind === "none") {
      return { ...outcome, skipped: "not_configured" };
    }
    const connection = await connections.usable();
    if (connection === null) {
      return { ...outcome, skipped: "disconnected" };
    }
    try {
      if (read.kind === "unreadable") {
        throw new BackupCopyError("manifest_unreadable", read.message);
      }
      const done = new Set((await uploadedRows()).map((row) => `${row.kind}:${row.name}`));
      const entries = [...read.manifest.files].sort((a, b) => a.at.localeCompare(b.at));
      for (const entry of entries) {
        for (const kind of DRIVE_BACKUP_KINDS) {
          if (kind === "weekly" && !entry.weekly) continue;
          if (done.has(`${kind}:${entry.file}`)) continue;
          if (signal?.aborted) return outcome;
          await copyOne(connection, entry, kind, signal);
          outcome.uploaded += 1;
        }
      }
      for (const kind of DRIVE_BACKUP_KINDS) {
        outcome.deleted += await rotate(connection, kind);
      }
      await db.delete(driveBackupFailures).where(eq(driveBackupFailures.origin, origin));
    } catch (error) {
      if (signal?.aborted) return outcome;
      const { code, message } =
        error instanceof BackupCopyError || error instanceof DriveApiError
          ? { code: error.code, message: error.message }
          : error instanceof HttpError
            ? { code: error.code, message: error.message }
            : { code: "copy_failed", message: "Copying the backups to Drive failed." };
      outcome.error = await recordFailure(code, message);
      log.error({ err: error, code }, "copying database backups to Drive failed");
    }
    return outcome;
  }

  /** Copies new backups and deletes copies past the retention. Never throws. */
  function sync(signal?: AbortSignal): Promise<SyncOutcome> {
    if (running === null) {
      running = syncNow(signal).finally(() => {
        running = null;
      });
    }
    return running;
  }

  async function status(): Promise<DriveBackupStatus> {
    const [isEnabled, read, row, rows, failure] = await Promise.all([
      enabled(),
      readManifest(),
      connections.current(),
      uploadedRows(),
      lastFailure(),
    ]);
    const usable = row !== null && row.status !== "disconnected" && row.secretCiphertext !== null;
    const files = read.kind === "ok" ? read.manifest.files : [];
    const newest = files.reduce<DriveBackupManifestFile | null>(
      (best, file) => (best === null || file.at > best.at ? file : best),
      null,
    );
    const live = rows.filter((upload) => upload.driveDeletedAt === null);
    const last = [...rows].sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime())[0];
    const unreadable: DriveLastError | null =
      read.kind === "unreadable"
        ? { code: "manifest_unreadable", message: read.message, at: clock.now().toISOString() }
        : null;
    const lastError = failure ?? unreadable;

    let state: DriveBackupState;
    if (read.kind === "none") state = "not_configured";
    else if (!isEnabled) state = "off";
    else if (!usable) state = "disconnected";
    else if (lastError !== null) state = "failing";
    else if (newest === null || live.some((u) => u.kind === "daily" && u.name === newest.file))
      state = "ok";
    else state = "waiting";

    return {
      state,
      enabled: isEnabled,
      folderPath: usable
        ? `${row.rootFolderPath.replace(/\/+$/, "")}/${DRIVE_BACKUP_FOLDER}/`
        : null,
      retention: { ...DRIVE_BACKUP_RETENTION },
      newestOnServer:
        newest === null ? null : { name: newest.file, backedUpAt: newest.at, bytes: newest.bytes },
      lastCopy:
        last === undefined
          ? null
          : {
              name: last.name,
              kind: last.kind,
              bytes: last.bytes,
              backedUpAt: last.backedUpAt.toISOString(),
              uploadedAt: last.uploadedAt.toISOString(),
              drivePath: last.drivePath,
            },
      inDrive: {
        daily: live.filter((u) => u.kind === "daily").length,
        weekly: live.filter((u) => u.kind === "weekly").length,
        bytes: live.reduce((sum, u) => sum + u.bytes, 0),
      },
      lastError,
    };
  }

  /** Turns copying on or off. On needs Drive connected here and backups handed over. */
  async function setEnabled(value: boolean, userId: string): Promise<DriveBackupStatus> {
    if (value) {
      if ((await readManifest()).kind === "none") {
        throw validationFailed([
          {
            path: "enabled",
            message:
              "This server's backup service doesn't hand encrypted backups over. Set BACKUP_DRIVE and BACKUP_AGE_RECIPIENT first.",
          },
        ]);
      }
      if ((await connections.usable()) === null) {
        throw validationFailed([
          { path: "enabled", message: "Connect Google Drive on this environment first." },
        ]);
      }
    }
    await transaction(db, async (tx) => {
      await tx
        .insert(archiveSettings)
        .values({ id: 1, backupsEnabled: value, updatedBy: userId })
        .onConflictDoUpdate({
          target: archiveSettings.id,
          set: { backupsEnabled: value, updatedBy: userId },
        });
      await audit(tx, {
        actorKind: "user",
        actorId: userId,
        action: "archive.backups.updated",
        targetType: "archive_settings",
        data: { enabled: value },
      });
    });
    return status();
  }

  /**
   * The oldest handed-over backup that copying should have taken by now (taken more than
   * `DRIVE_BACKUP_LATE_MS` ago and not in Drive), while copying is on; null otherwise.
   */
  async function late(): Promise<DriveBackupManifestFile | null> {
    if (!(await enabled())) return null;
    const read = await readManifest();
    if (read.kind !== "ok") return null;
    // By name: the name is the dump's time, so another encryption of it is the same backup.
    const copied = new Set((await uploadedRows("daily")).map((row) => row.name));
    const cutoff = clock.now().getTime() - DRIVE_BACKUP_LATE_MS;
    const overdue = read.manifest.files
      .filter((file) => Date.parse(file.at) < cutoff && !copied.has(file.file))
      .sort((a, b) => a.at.localeCompare(b.at));
    return overdue[0] ?? null;
  }

  return { readManifest, sync, status, setEnabled, late };
}
