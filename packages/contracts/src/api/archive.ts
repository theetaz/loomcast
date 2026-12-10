import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { PlatformSchema } from "../enums";
import { ItemPreviewSchema } from "./content";

// Archiving old post videos to the owner's Google Drive. A Drive connection belongs to one
// environment (its `APP_ORIGIN`), so a database copied from production never writes to
// production's Drive folder. Each archived asset keeps its record and a thumbnail; its bytes move
// to Drive and leave the server once Drive's checksum matches.

/**
 * A Drive connection's state:
 * - `active`: the refresh token works;
 * - `error`: Google refused the token or did not answer; `lastError` says why;
 * - `disconnected`: the owner disconnected it; the token is gone and archived files stay in Drive.
 */
export const DRIVE_CONNECTION_STATUSES = ["active", "error", "disconnected"] as const;
export const DriveConnectionStatusSchema = z.enum(DRIVE_CONNECTION_STATUSES);
export type DriveConnectionStatus = (typeof DRIVE_CONNECTION_STATUSES)[number];

/** The only Drive permission Loomcast asks for: the files it creates, nothing else. */
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/** Scopes of the Drive sign-in: `drive.file` plus the account's email and name for its label. */
export const DRIVE_OAUTH_SCOPES = ["openid", "email", "profile", DRIVE_FILE_SCOPE] as const;

/** The folder every environment's archive folder sits in, at the top of the owner's Drive. */
export const DRIVE_BACKUPS_FOLDER = "VPS Backups";

/** Where the owner returns after the Drive sign-in: `?drive=connected` or `?drive_error=<code>`. */
export const STORAGE_SETTINGS_PATH = "/settings/storage";

/**
 * Why a Drive sign-in did not connect, as `?drive_error=` on the return to the settings page:
 * - `access_denied`: the owner closed or declined Google's consent screen;
 * - `scope_missing`: the owner unticked the Drive permission;
 * - `state_expired`: the sign-in took longer than 10 minutes;
 * - `state_invalid`: the sign-in link was unknown or already used;
 * - `no_refresh_token`: Google granted no lasting access;
 * - `account_mismatch`: another Google account than the one holding the archived files;
 * - `exchange_failed`: Google refused the code;
 * - `folder_failed`: the archive folder could not be created;
 * - `redirect_mismatch`: the address the sign-in started from is not one this server may use;
 * - `not_configured`: the server has no Google client, or no vault key.
 */
export const DRIVE_CONNECT_ERRORS = [
  "access_denied",
  "scope_missing",
  "state_expired",
  "state_invalid",
  "no_refresh_token",
  "account_mismatch",
  "exchange_failed",
  "folder_failed",
  "redirect_mismatch",
  "not_configured",
] as const;
export const DriveConnectErrorSchema = z.enum(DRIVE_CONNECT_ERRORS);
export type DriveConnectError = (typeof DRIVE_CONNECT_ERRORS)[number];

/** An error Loomcast recorded, with a stable code and words for people. */
export const ArchiveErrorSchema = z.object({
  code: z.string().min(1).max(64),
  message: z.string().max(2_000),
});
export type ArchiveError = z.infer<typeof ArchiveErrorSchema>;

/** The connection's last failure, with when it happened. */
export const DriveLastErrorSchema = ArchiveErrorSchema.extend({ at: TimestampSchema });
export type DriveLastError = z.infer<typeof DriveLastErrorSchema>;

/** This environment's Drive connection, as the owner sees it. Never holds a token. */
export const DriveConnectionSchema = z.object({
  status: DriveConnectionStatusSchema,
  accountEmail: z.string(),
  accountName: z.string().nullable(),
  rootFolderId: z.string(),
  rootFolderPath: z.string(),
  connectedAt: TimestampSchema,
  lastOkAt: TimestampSchema.nullable(),
  lastError: DriveLastErrorSchema.nullable(),
});
export type DriveConnection = z.infer<typeof DriveConnectionSchema>;

/**
 * `GET /api/drive/status` (owner). `origin` is this environment's origin; `connection` is the row
 * made on it (or null). Rows made on other origins (a production row in a copied database) are
 * listed in `otherEnvironments` and never used. `quota` is null when Drive could not be read or no
 * connection is usable; `limitBytes` is null on a plan without a limit.
 */
export const DriveStatusSchema = z.object({
  configured: z.boolean(),
  origin: z.string(),
  plannedRootPath: z.string(),
  connection: DriveConnectionSchema.nullable(),
  otherEnvironments: z.array(z.object({ origin: z.string(), accountEmail: z.string() })),
  quota: z
    .object({
      limitBytes: z.number().int().min(0).nullable(),
      usageBytes: z.number().int().min(0),
    })
    .nullable(),
  archived: z.object({ files: z.number().int().min(0), bytes: z.number().int().min(0) }),
});
export type DriveStatus = z.infer<typeof DriveStatusSchema>;

/** The Drive callback's query. Every field is optional: a refused sign-in carries only `error`. */
export const DriveCallbackQuerySchema = z.object({
  code: z.string().max(2_048).optional(),
  state: z.string().max(512).optional(),
  error: z.string().max(256).optional(),
  scope: z.string().max(2_048).optional(),
});
export type DriveCallbackQuery = z.infer<typeof DriveCallbackQuerySchema>;

/** Ranges of the archive policy fields. */
export const ARCHIVE_SETTINGS_LIMITS = {
  afterDays: { min: 1, max: 3_650 },
  /** Decimal megabytes: 0 to 10,000 MB. */
  minBytes: { min: 0, max: 10_000_000_000 },
  runHourUtc: { min: 0, max: 23 },
  maxGbPerRun: { min: 1, max: 100 },
  publicCopyTtlDays: { min: 1, max: 365 },
} as const;

/** The policy until the owner changes it. Archiving starts off. */
export const ARCHIVE_SETTINGS_DEFAULTS = {
  enabled: false,
  afterDays: 30,
  /** 1 MB, decimal, as the web app shows sizes. */
  minBytes: 1_000_000,
  /** After the 02:30 UTC database backup. */
  runHourUtc: 3,
  maxGbPerRun: 5,
  publicCopyTtlDays: 14,
  workspaceIds: null,
} as const;

/** Most workspaces the policy may name. */
export const ARCHIVE_MAX_WORKSPACES = 200;

const int = (range: { min: number; max: number }) => z.number().int().min(range.min).max(range.max);

/** The archive policy fields the owner edits. `workspaceIds: null` means every workspace. */
export const ArchiveSettingsFields = {
  /** Archives every day at `runHourUtc`. "Run now" works either way. */
  enabled: z.boolean(),
  afterDays: int(ARCHIVE_SETTINGS_LIMITS.afterDays),
  minBytes: int(ARCHIVE_SETTINGS_LIMITS.minBytes),
  runHourUtc: int(ARCHIVE_SETTINGS_LIMITS.runHourUtc),
  maxGbPerRun: int(ARCHIVE_SETTINGS_LIMITS.maxGbPerRun),
  publicCopyTtlDays: int(ARCHIVE_SETTINGS_LIMITS.publicCopyTtlDays),
  workspaceIds: z
    .array(IdSchema)
    .min(1)
    .max(ARCHIVE_MAX_WORKSPACES)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Ids must not repeat" })
    .nullable(),
};

/** `GET /api/archive/settings`. `nextRunAt` is the next scheduled run, null while off. */
export const ArchiveSettingsSchema = z.object({
  ...ArchiveSettingsFields,
  nextRunAt: TimestampSchema.nullable(),
});
export type ArchiveSettings = z.infer<typeof ArchiveSettingsSchema>;

/** `PUT /api/archive/settings`: every field. 422 with per-field errors. */
export const UpdateArchiveSettingsRequestSchema = z.object(ArchiveSettingsFields);
export type UpdateArchiveSettingsRequest = z.infer<typeof UpdateArchiveSettingsRequestSchema>;

/** Counts and bytes. */
export const FileTotalsSchema = z.object({
  files: z.number().int().min(0),
  bytes: z.number().int().min(0),
});
export type FileTotals = z.infer<typeof FileTotalsSchema>;

/**
 * `GET /api/archive/preview` (owner): what the next live run would archive, by workspace, with
 * nothing changed. `missing` counts eligible files whose object is not on this server (a local copy
 * of production); a run skips them. `kept` sums the media kept on the server (`archive.kept`).
 */
export const ArchivePreviewSchema = z.object({
  eligible: FileTotalsSchema.extend({ missing: z.number().int().min(0) }),
  byWorkspace: z.array(FileTotalsSchema.extend({ workspaceId: IdSchema })),
  kept: FileTotalsSchema.extend({ items: z.number().int().min(0) }),
  cutoffDays: z.number().int().min(1),
  generatedAt: TimestampSchema,
});
export type ArchivePreview = z.infer<typeof ArchivePreviewSchema>;

/** Statuses of a post that keep its media on the server. */
export const KEPT_POST_STATUSES = ["failed", "missed", "cancelled"] as const;

/** One item whose media is kept on the server: its posts never went out. */
export const KeptItemSchema = z.object({
  itemId: IdSchema,
  workspaceId: IdSchema,
  title: z.string(),
  seriesName: z.string().nullable(),
  preview: ItemPreviewSchema.nullable(),
  assetIds: z.array(IdSchema).min(1),
  files: z.number().int().min(1),
  bytes: z.number().int().min(0),
  /** The posts that keep it, newest first. */
  posts: z.array(
    z.object({
      platform: PlatformSchema,
      status: z.enum(KEPT_POST_STATUSES),
      scheduledAt: TimestampSchema,
    }),
  ),
});
export type KeptItem = z.infer<typeof KeptItemSchema>;

/** Most kept items one page returns. */
export const MAX_KEPT_PAGE = 100;

/** `GET /api/archive/kept?cursor=&limit=`: items grouped by workspace, then newest last try first. */
export const KeptQuerySchema = z.object({
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_KEPT_PAGE).optional(),
});
export type KeptQuery = z.infer<typeof KeptQuerySchema>;

export const KeptPageSchema = z.object({
  items: z.array(KeptItemSchema),
  nextCursor: z.string().nullable(),
});
export type KeptPage = z.infer<typeof KeptPageSchema>;

/** Most assets one kept action takes. */
export const MAX_KEPT_ACTION_ASSETS = 500;

/** `POST /api/archive/kept/archive` and `/delete`. */
export const KeptAssetsRequestSchema = z.object({
  assetIds: z
    .array(IdSchema)
    .min(1)
    .max(MAX_KEPT_ACTION_ASSETS)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Ids must not repeat" }),
});
export type KeptAssetsRequest = z.infer<typeof KeptAssetsRequestSchema>;

/** What `POST /api/archive/kept/delete` did. Failed ids stay kept. */
export const KeptDeleteResponseSchema = z.object({
  deleted: z.array(IdSchema),
  failed: z.array(z.object({ assetId: IdSchema, code: z.string(), message: z.string() })),
  bytesFreed: z.number().int().min(0),
});
export type KeptDeleteResponse = z.infer<typeof KeptDeleteResponseSchema>;

/** The asset kinds an archive run moves. Posters, voice, research files and frames stay. */
export const ARCHIVE_KINDS = ["media", "render", "studio"] as const;

/** `GET /api/archive/storage` (owner): what the server holds, by kind and workspace. */
export const ArchiveStorageSchema = z.object({
  totals: FileTotalsSchema,
  byKind: z.array(FileTotalsSchema.extend({ kind: z.string() })),
  byWorkspace: z.array(
    z.object({
      workspaceId: IdSchema,
      bytes: z.number().int().min(0),
      keptBytes: z.number().int().min(0),
      archivedBytes: z.number().int().min(0),
    }),
  ),
  archived: FileTotalsSchema,
  /** Bytes runs deleted from the server, the public bucket sweep included. */
  freedBytes: z.number().int().min(0),
  firstRunAt: TimestampSchema.nullable(),
});
export type ArchiveStorage = z.infer<typeof ArchiveStorageSchema>;

export const ARCHIVE_RUN_MODES = ["dry_run", "live"] as const;
export const ArchiveRunModeSchema = z.enum(ARCHIVE_RUN_MODES);
export type ArchiveRunMode = (typeof ARCHIVE_RUN_MODES)[number];

export const ARCHIVE_RUN_TRIGGERS = ["schedule", "manual"] as const;
export const ArchiveRunTriggerSchema = z.enum(ARCHIVE_RUN_TRIGGERS);
export type ArchiveRunTrigger = (typeof ARCHIVE_RUN_TRIGGERS)[number];

/**
 * - `running`: moving files now;
 * - `finished`: done, possibly with per-file errors;
 * - `failed`: stopped early (Drive refused the connection, or the run crashed);
 * - `skipped`: nothing ran (Drive not connected on this environment).
 */
export const ARCHIVE_RUN_STATUSES = ["running", "finished", "failed", "skipped"] as const;
export const ArchiveRunStatusSchema = z.enum(ARCHIVE_RUN_STATUSES);
export type ArchiveRunStatus = (typeof ARCHIVE_RUN_STATUSES)[number];

/** Most errors a run keeps; `errorCount` counts every one. */
export const ARCHIVE_RUN_ERRORS_CAP = 100;

/** One file a run could not archive, or a warning about one. */
export const ArchiveRunErrorSchema = ArchiveErrorSchema.extend({
  assetId: IdSchema.optional(),
  itemId: IdSchema.optional(),
  itemTitle: z.string().optional(),
  workspaceName: z.string().optional(),
  filename: z.string().optional(),
});
export type ArchiveRunError = z.infer<typeof ArchiveRunErrorSchema>;

export const ArchiveRunSchema = z.object({
  id: IdSchema,
  startedAt: TimestampSchema,
  finishedAt: TimestampSchema.nullable(),
  mode: ArchiveRunModeSchema,
  trigger: ArchiveRunTriggerSchema,
  status: ArchiveRunStatusSchema,
  scanned: z.number().int().min(0),
  archived: z.number().int().min(0),
  bytesFreed: z.number().int().min(0),
  skipped: z.number().int().min(0),
  errors: z.array(ArchiveRunErrorSchema),
  errorCount: z.number().int().min(0),
  /** While running: files done of the run's total, and bytes freed so far. */
  progress: z
    .object({
      done: z.number().int().min(0),
      total: z.number().int().min(0),
      bytesFreed: z.number().int().min(0),
    })
    .nullable(),
});
export type ArchiveRun = z.infer<typeof ArchiveRunSchema>;

/** `GET /api/archive/runs?page&pageSize`, newest first. */
export const ArchiveRunsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
export type ArchiveRunsQuery = z.infer<typeof ArchiveRunsQuerySchema>;

/** `POST /api/archive/runs`: start a run now. 409 `run_in_progress`, 409 `archive_unavailable`. */
export const StartArchiveRunRequestSchema = z.object({
  mode: ArchiveRunModeSchema.default("live"),
});
export type StartArchiveRunRequest = z.input<typeof StartArchiveRunRequestSchema>;

/** Why an archived file cannot be downloaded or restored on this environment. */
export const ARCHIVE_UNAVAILABLE_REASONS = [
  "other_environment",
  "not_connected",
  "connection_error",
] as const;
export type ArchiveUnavailableReason = (typeof ARCHIVE_UNAVAILABLE_REASONS)[number];

export const ARCHIVE_RESTORE_STATES = ["queued", "running", "failed"] as const;
export type ArchiveRestoreState = (typeof ARCHIVE_RESTORE_STATES)[number];

/**
 * An archived (or discarded after archiving) asset's Drive copy. `drivePath` and `driveFileId` are
 * the owner's only; others get null. `restore` is set while a restore runs or after it failed.
 */
export const AssetArchiveSchema = z.object({
  archivedAt: TimestampSchema,
  bytes: z.number().int().min(0),
  origin: z.string(),
  thumbnailAssetId: IdSchema.nullable(),
  available: z.boolean(),
  unavailableReason: z.enum(ARCHIVE_UNAVAILABLE_REASONS).nullable(),
  drivePath: z.string().nullable(),
  driveFileId: z.string().nullable(),
  restoredAt: TimestampSchema.nullable(),
  discardedAt: TimestampSchema.nullable(),
  driveDeletedAt: TimestampSchema.nullable(),
  restore: z
    .object({
      state: z.enum(ARCHIVE_RESTORE_STATES),
      bytesDone: z.number().int().min(0).nullable(),
      error: ArchiveErrorSchema.nullable(),
    })
    .nullable(),
});
export type AssetArchive = z.infer<typeof AssetArchiveSchema>;

/**
 * `POST /api/assets/:id/discard` (owner). `deleteFromDrive` also deletes the Drive file for good,
 * after checking it is inside this environment's archive folder (409 `outside_root` otherwise).
 */
export const DiscardAssetRequestSchema = z.object({
  deleteFromDrive: z.boolean().default(false),
  /** The word the owner typed; the server does not require it. */
  confirm: z.string().max(512).optional(),
});
export type DiscardAssetRequest = z.input<typeof DiscardAssetRequestSchema>;

/** `POST /api/content/:id/discard-media` (owner): every archived asset of the item. */
export const DiscardItemMediaRequestSchema = DiscardAssetRequestSchema;
export type DiscardItemMediaRequest = z.input<typeof DiscardItemMediaRequestSchema>;

// ---------------------------------------------------------------- database backups in Drive
//
// The backup service (infra/backup/backup.sh) encrypts each night's database backup with the
// owner's age key and hands the encrypted file to the api in BACKUP_DIR/drive/, listed in
// `index.json`. The api copies new files to `<root>/database/daily/` (and `weekly/`) in this
// environment's Drive folder and keeps the newest `DRIVE_BACKUP_RETENTION` of each. The api never
// sees an unencrypted backup.

/** Drive keeps as many database backups as the server: the newest 14 daily and 8 weekly. */
export const DRIVE_BACKUP_RETENTION = { daily: 14, weekly: 8 } as const;

export const DRIVE_BACKUP_KINDS = ["daily", "weekly"] as const;
export const DriveBackupKindSchema = z.enum(DRIVE_BACKUP_KINDS);
export type DriveBackupKind = (typeof DRIVE_BACKUP_KINDS)[number];

/** The folder of database backups under the environment's root folder. */
export const DRIVE_BACKUP_FOLDER = "database";

/** The name of an encrypted backup the backup service hands over. */
export const DRIVE_BACKUP_NAME_RE = /^loomcast-\d{8}T\d{6}Z\.dump\.age$/;

/** Most files the hand-over list may name. */
export const MAX_DRIVE_BACKUP_MANIFEST_FILES = 50;

/** One encrypted backup in the hand-over list. `sha256` is of the encrypted file. */
export const DriveBackupManifestFileSchema = z.object({
  file: z.string().regex(DRIVE_BACKUP_NAME_RE),
  at: TimestampSchema,
  bytes: z.number().int().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  weekly: z.boolean(),
});
export type DriveBackupManifestFile = z.infer<typeof DriveBackupManifestFileSchema>;

/** `BACKUP_DIR/drive/index.json`, written by the backup service. */
export const DriveBackupManifestSchema = z.object({
  version: z.literal(1),
  files: z.array(DriveBackupManifestFileSchema).max(MAX_DRIVE_BACKUP_MANIFEST_FILES),
});
export type DriveBackupManifest = z.infer<typeof DriveBackupManifestSchema>;

/**
 * - `not_configured`: the server has no backup directory, or its backup service hands no
 *   encrypted backups over (`BACKUP_DRIVE` and `BACKUP_AGE_RECIPIENT` in backup.env);
 * - `off`: the owner has not turned copying on;
 * - `disconnected`: copying is on, but Google Drive is not connected on this environment;
 * - `waiting`: the newest backup is not in Drive yet; the hourly copy takes it;
 * - `ok`: the newest backup is in Drive;
 * - `failing`: the last copy failed; `lastError` says why.
 */
export const DRIVE_BACKUP_STATES = [
  "not_configured",
  "off",
  "disconnected",
  "waiting",
  "ok",
  "failing",
] as const;
export const DriveBackupStateSchema = z.enum(DRIVE_BACKUP_STATES);
export type DriveBackupState = (typeof DRIVE_BACKUP_STATES)[number];

/** A backup copied to Drive. */
export const DriveBackupCopySchema = z.object({
  name: z.string(),
  kind: DriveBackupKindSchema,
  bytes: z.number().int().min(0),
  backedUpAt: TimestampSchema,
  uploadedAt: TimestampSchema,
  drivePath: z.string(),
});
export type DriveBackupCopy = z.infer<typeof DriveBackupCopySchema>;

/**
 * `GET /api/archive/backups` (owner). `folderPath` is where the copies go
 * (`VPS Backups/loomcast/database/`), or null without a Drive connection here. `newestOnServer` is
 * the newest encrypted backup handed over, or null.
 */
export const DriveBackupStatusSchema = z.object({
  state: DriveBackupStateSchema,
  enabled: z.boolean(),
  folderPath: z.string().nullable(),
  retention: z.object({
    daily: z.number().int().min(1),
    weekly: z.number().int().min(1),
  }),
  newestOnServer: z
    .object({ name: z.string(), backedUpAt: TimestampSchema, bytes: z.number().int().min(0) })
    .nullable(),
  lastCopy: DriveBackupCopySchema.nullable(),
  inDrive: z.object({
    daily: z.number().int().min(0),
    weekly: z.number().int().min(0),
    bytes: z.number().int().min(0),
  }),
  lastError: DriveLastErrorSchema.nullable(),
});
export type DriveBackupStatus = z.infer<typeof DriveBackupStatusSchema>;

/**
 * `PUT /api/archive/backups` (owner). Turning copying on needs Drive connected here and a backup
 * service that hands encrypted backups over (400 `validation_failed` otherwise).
 */
export const UpdateDriveBackupsRequestSchema = z.object({ enabled: z.boolean() });
export type UpdateDriveBackupsRequest = z.infer<typeof UpdateDriveBackupsRequestSchema>;
