import {
  ARCHIVE_RESTORE_STATES,
  ARCHIVE_RUN_MODES,
  ARCHIVE_RUN_STATUSES,
  ARCHIVE_RUN_TRIGGERS,
  ARCHIVE_SETTINGS_DEFAULTS,
  ARCHIVE_SETTINGS_LIMITS,
  type ArchiveError,
  type ArchiveRestoreState,
  type ArchiveRunError,
  type ArchiveRunMode,
  type ArchiveRunStatus,
  type ArchiveRunTrigger,
  DRIVE_BACKUP_KINDS,
  DRIVE_CONNECTION_STATUSES,
  type DriveBackupKind,
  type DriveConnectionStatus,
  type DriveLastError,
} from "@loomcast/contracts";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { assets } from "./assets";
import { CHANNEL_SECRET_NONCE_BYTES, CHANNEL_SECRET_TAG_BYTES } from "./channels";
import { bytea, createdAt, timestamptz, uuidPrimaryKey } from "./columns";
import { users } from "./users";

const NONCE_BYTES = sql.raw(String(CHANNEL_SECRET_NONCE_BYTES));
const TAG_BYTES = sql.raw(String(CHANNEL_SECRET_TAG_BYTES));

function inList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(", "));
}

function updatedAt() {
  return timestamptz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
}

/**
 * The owner's Google Drive, connected from one environment. `origin` is the `APP_ORIGIN` of the
 * server that made the connection, and a server only ever uses the row of its own origin: a
 * database copied from production keeps production's row, which a local server lists as "another
 * environment" and never reads the token of.
 *
 * - **Credentials** use the vault columns of `channels`: `secretCiphertext` (the sealed refresh
 *   token with the 16-byte GCM tag appended), the 12-byte `secretNonce` and `keyVersion`, set or
 *   cleared together, bound to the row by `driveConnectionAad(id)`. A disconnected row holds none
 *   (`drive_connections_secret_status_ck`). Never select them into a response or a log line; vault
 *   rotation covers this table.
 * - **Folder.** `rootFolderId` is this environment's archive folder (`VPS Backups/loomcast/` in
 *   production, `VPS Backups/loomcast-<host>/` elsewhere). Every Drive delete checks the file sits
 *   under it.
 * - `accountId` is Google's stable user id (`sub`), so a reconnect with another account is caught.
 */
export const driveConnections = pgTable(
  "drive_connections",
  {
    id: uuidPrimaryKey(),
    origin: text("origin").notNull(),
    accountId: text("account_id").notNull(),
    accountEmail: text("account_email").notNull(),
    accountName: text("account_name"),
    rootFolderId: text("root_folder_id").notNull(),
    rootFolderPath: text("root_folder_path").notNull(),
    secretCiphertext: bytea("secret_ciphertext"),
    secretNonce: bytea("secret_nonce"),
    keyVersion: integer("key_version"),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    status: text("status").$type<DriveConnectionStatus>().notNull().default("active"),
    connectedByUser: uuid("connected_by_user").references(() => users.id, {
      onDelete: "set null",
    }),
    connectedAt: timestamptz("connected_at").notNull(),
    lastOkAt: timestamptz("last_ok_at"),
    lastError: jsonb("last_error").$type<DriveLastError>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("drive_connections_origin_uq").on(t.origin),
    check(
      "drive_connections_status_ck",
      sql`${t.status} in (${inList(DRIVE_CONNECTION_STATUSES)})`,
    ),
    check(
      "drive_connections_secret_ck",
      sql`num_nulls(${t.secretCiphertext}, ${t.secretNonce}, ${t.keyVersion}) in (0, 3)`,
    ),
    check(
      "drive_connections_secret_status_ck",
      sql`(${t.status} = 'disconnected') = (${t.secretCiphertext} is null)`,
    ),
    check(
      "drive_connections_secret_nonce_ck",
      sql`octet_length(${t.secretNonce}) = ${NONCE_BYTES}`,
    ),
    check(
      "drive_connections_secret_ciphertext_ck",
      sql`octet_length(${t.secretCiphertext}) > ${TAG_BYTES}`,
    ),
    check("drive_connections_key_version_ck", sql`${t.keyVersion} >= 1`),
  ],
);

/**
 * A Drive sign-in started by `drive.connectStart`: the state sent to Google is stored only as its
 * SHA-256 (lowercase hex), bound to the user, valid for 10 minutes and used once, like
 * `oauth_states`. `origin` is the environment the connection is for and `redirectUri` the exact
 * address Google was given, which the code exchange must repeat. The PKCE verifier is sealed in the
 * vault columns (`driveOAuthStateAad(id)`) and cleared when the state is consumed.
 */
export const driveOAuthStates = pgTable(
  "drive_oauth_states",
  {
    id: uuidPrimaryKey(),
    stateHash: text("state_hash").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    origin: text("origin").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    pkceCiphertext: bytea("pkce_ciphertext"),
    pkceNonce: bytea("pkce_nonce"),
    keyVersion: integer("key_version"),
    expiresAt: timestamptz("expires_at").notNull(),
    usedAt: timestamptz("used_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("drive_oauth_states_state_hash_uq").on(t.stateHash),
    index("drive_oauth_states_expires_at_idx").on(t.expiresAt),
    check("drive_oauth_states_state_hash_ck", sql`${t.stateHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "drive_oauth_states_pkce_ck",
      sql`num_nulls(${t.pkceCiphertext}, ${t.pkceNonce}, ${t.keyVersion}) in (0, 3)`,
    ),
    check("drive_oauth_states_pkce_nonce_ck", sql`octet_length(${t.pkceNonce}) = ${NONCE_BYTES}`),
    check(
      "drive_oauth_states_pkce_ciphertext_ck",
      sql`octet_length(${t.pkceCiphertext}) > ${TAG_BYTES}`,
    ),
    check("drive_oauth_states_key_version_ck", sql`${t.keyVersion} >= 1`),
    check(
      "drive_oauth_states_pkce_used_ck",
      sql`${t.usedAt} is null or ${t.pkceCiphertext} is null`,
    ),
    check("drive_oauth_states_expires_at_ck", sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

/** Drive folder ids by path under a connection's root (`media/cutaway/2026/2026-11`), cached. */
export const driveFolders = pgTable(
  "drive_folders",
  {
    id: uuidPrimaryKey(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => driveConnections.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    folderId: text("folder_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("drive_folders_connection_id_path_uq").on(t.connectionId, t.path)],
);

/**
 * The archive policy: one row (`id = 1`). No row means `ARCHIVE_SETTINGS_DEFAULTS`, so archiving
 * starts off. `workspaceIds` null means every workspace.
 */
export const archiveSettings = pgTable(
  "archive_settings",
  {
    id: smallint("id").primaryKey().default(1),
    enabled: boolean("enabled").notNull().default(ARCHIVE_SETTINGS_DEFAULTS.enabled),
    afterDays: integer("after_days").notNull().default(ARCHIVE_SETTINGS_DEFAULTS.afterDays),
    minBytes: bigint("min_bytes", { mode: "number" })
      .notNull()
      .default(ARCHIVE_SETTINGS_DEFAULTS.minBytes),
    runHourUtc: smallint("run_hour_utc").notNull().default(ARCHIVE_SETTINGS_DEFAULTS.runHourUtc),
    maxGbPerRun: smallint("max_gb_per_run")
      .notNull()
      .default(ARCHIVE_SETTINGS_DEFAULTS.maxGbPerRun),
    publicCopyTtlDays: smallint("public_copy_ttl_days")
      .notNull()
      .default(ARCHIVE_SETTINGS_DEFAULTS.publicCopyTtlDays),
    workspaceIds: uuid("workspace_ids").array(),
    /** Copy the encrypted database backups to Drive (`drive_backup_uploads`). Off by default. */
    backupsEnabled: boolean("backups_enabled").notNull().default(false),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => {
    const L = ARCHIVE_SETTINGS_LIMITS;
    const between = (column: unknown, range: { min: number; max: number }) =>
      sql`${column} between ${sql.raw(String(range.min))} and ${sql.raw(String(range.max))}`;
    return [
      check("archive_settings_singleton_ck", sql`${t.id} = 1`),
      check(
        "archive_settings_ranges_ck",
        sql`${between(t.afterDays, L.afterDays)} and ${between(t.minBytes, L.minBytes)} and ${between(t.runHourUtc, L.runHourUtc)} and ${between(t.maxGbPerRun, L.maxGbPerRun)} and ${between(t.publicCopyTtlDays, L.publicCopyTtlDays)}`,
      ),
      check(
        "archive_settings_workspace_ids_ck",
        sql`${t.workspaceIds} is null or cardinality(${t.workspaceIds}) >= 1`,
      ),
    ];
  },
);

/** A run's progress while it moves files. */
export interface ArchiveRunProgress {
  done: number;
  total: number;
  bytesFreed: number;
}

/**
 * One archive run: the daily scheduled run, "Run now", or kept media archived anyway (`assetIds`
 * names them). At most one run is `running` at a time (`archive_runs_running_uq`). `errors` keeps
 * the first `ARCHIVE_RUN_ERRORS_CAP`; `errorCount` counts them all. `bytesFreed` includes the
 * public bucket sweep.
 */
export const archiveRuns = pgTable(
  "archive_runs",
  {
    id: uuidPrimaryKey(),
    mode: text("mode").$type<ArchiveRunMode>().notNull(),
    trigger: text("trigger").$type<ArchiveRunTrigger>().notNull(),
    status: text("status").$type<ArchiveRunStatus>().notNull().default("running"),
    scanned: integer("scanned").notNull().default(0),
    archived: integer("archived").notNull().default(0),
    bytesFreed: bigint("bytes_freed", { mode: "number" }).notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    errors: jsonb("errors").$type<ArchiveRunError[]>().notNull().default([]),
    errorCount: integer("error_count").notNull().default(0),
    progress: jsonb("progress").$type<ArchiveRunProgress>(),
    assetIds: uuid("asset_ids").array(),
    startedBy: uuid("started_by").references(() => users.id, { onDelete: "set null" }),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    finishedAt: timestamptz("finished_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("archive_runs_started_at_idx").on(t.startedAt.desc()),
    uniqueIndex("archive_runs_running_uq").on(t.status).where(sql`${t.status} = 'running'`),
    check("archive_runs_mode_ck", sql`${t.mode} in (${inList(ARCHIVE_RUN_MODES)})`),
    check("archive_runs_trigger_ck", sql`${t.trigger} in (${inList(ARCHIVE_RUN_TRIGGERS)})`),
    check("archive_runs_status_ck", sql`${t.status} in (${inList(ARCHIVE_RUN_STATUSES)})`),
    check(
      "archive_runs_counts_ck",
      sql`${t.scanned} >= 0 and ${t.archived} >= 0 and ${t.bytesFreed} >= 0 and ${t.skipped} >= 0 and ${t.errorCount} >= 0`,
    ),
  ],
);

/**
 * An asset's copy in Google Drive. Every asset sharing a stored object gets its own row pointing
 * at the same Drive file. The row stays after a restore (`restoredAt`, the Drive copy is kept) and
 * after a discard (`discardedAt`, and `driveDeletedAt` once the Drive file is deleted).
 *
 * `restoreStatus` is set while a restore is queued or running and when it failed (with
 * `restoreError`); a finished restore clears it.
 */
export const assetArchives = pgTable(
  "asset_archives",
  {
    assetId: uuid("asset_id")
      .primaryKey()
      .references(() => assets.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(() => driveConnections.id, {
      onDelete: "set null",
    }),
    /** The environment that archived it (the connection's origin). */
    origin: text("origin").notNull(),
    driveFileId: text("drive_file_id").notNull(),
    drivePath: text("drive_path").notNull(),
    /** Lowercase hex MD5 Drive reported, equal to the one computed while uploading. */
    md5: char("md5", { length: 32 }).notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    thumbnailAssetId: uuid("thumbnail_asset_id").references(() => assets.id, {
      onDelete: "set null",
    }),
    archivedAt: timestamptz("archived_at").notNull(),
    archivedByRun: uuid("archived_by_run").references(() => archiveRuns.id, {
      onDelete: "set null",
    }),
    restoredAt: timestamptz("restored_at"),
    discardedAt: timestamptz("discarded_at"),
    driveDeletedAt: timestamptz("drive_deleted_at"),
    restoreStatus: text("restore_status").$type<ArchiveRestoreState>(),
    restoreBytesDone: bigint("restore_bytes_done", { mode: "number" }),
    restoreError: jsonb("restore_error").$type<ArchiveError>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("asset_archives_drive_file_id_idx").on(t.driveFileId),
    index("asset_archives_connection_id_idx").on(t.connectionId),
    check("asset_archives_md5_ck", sql`${t.md5} ~ '^[0-9a-f]{32}$'`),
    check("asset_archives_bytes_ck", sql`${t.bytes} >= 0`),
    check(
      "asset_archives_restore_status_ck",
      sql`${t.restoreStatus} is null or ${t.restoreStatus} in (${inList(ARCHIVE_RESTORE_STATES)})`,
    ),
  ],
);

/**
 * One encrypted database backup copied to Drive, per environment (`origin`) and kind: a weekly
 * backup has a `daily` and a `weekly` row, in their own folders. A row is written once Drive
 * reports the same MD5 and size as the bytes read; `driveDeletedAt` is set when the copy passes
 * the retention and is deleted. A failed copy leaves no row; the error goes to
 * `drive_backup_failures`.
 */
export const driveBackupUploads = pgTable(
  "drive_backup_uploads",
  {
    id: uuidPrimaryKey(),
    origin: text("origin").notNull(),
    connectionId: uuid("connection_id").references(() => driveConnections.id, {
      onDelete: "set null",
    }),
    kind: text("kind").$type<DriveBackupKind>().notNull(),
    /** `loomcast-<stamp>.dump.age`. */
    name: text("name").notNull(),
    /** When the backup service took the backup. */
    backedUpAt: timestamptz("backed_up_at").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    sha256: char("sha256", { length: 64 }).notNull(),
    md5: char("md5", { length: 32 }).notNull(),
    driveFileId: text("drive_file_id").notNull(),
    drivePath: text("drive_path").notNull(),
    uploadedAt: timestamptz("uploaded_at").notNull(),
    driveDeletedAt: timestamptz("drive_deleted_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("drive_backup_uploads_origin_kind_name_uq").on(t.origin, t.kind, t.name),
    check("drive_backup_uploads_kind_ck", sql`${t.kind} in (${inList(DRIVE_BACKUP_KINDS)})`),
    check("drive_backup_uploads_md5_ck", sql`${t.md5} ~ '^[0-9a-f]{32}$'`),
    check("drive_backup_uploads_sha256_ck", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("drive_backup_uploads_bytes_ck", sql`${t.bytes} > 0`),
  ],
);

/**
 * The last failed copy of database backups, per environment: cleared by the next successful
 * copy. One row per origin.
 */
export const driveBackupFailures = pgTable("drive_backup_failures", {
  origin: text("origin").primaryKey(),
  error: jsonb("error").$type<DriveLastError>().notNull(),
  createdAt: createdAt(),
});

export type DriveConnectionRow = typeof driveConnections.$inferSelect;
export type NewDriveConnectionRow = typeof driveConnections.$inferInsert;
export type DriveOAuthStateRow = typeof driveOAuthStates.$inferSelect;
export type DriveFolderRow = typeof driveFolders.$inferSelect;
export type ArchiveSettingsRow = typeof archiveSettings.$inferSelect;
export type ArchiveRunRow = typeof archiveRuns.$inferSelect;
export type AssetArchiveRow = typeof assetArchives.$inferSelect;
export type NewAssetArchiveRow = typeof assetArchives.$inferInsert;
export type DriveBackupUploadRow = typeof driveBackupUploads.$inferSelect;
export type NewDriveBackupUploadRow = typeof driveBackupUploads.$inferInsert;
