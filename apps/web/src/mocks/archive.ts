import {
  type ApiError,
  ARCHIVE_SETTINGS_DEFAULTS,
  type ArchivePreview,
  type ArchiveRun,
  type ArchiveSettings,
  type ArchiveStorage,
  type AssetDetail,
  DiscardAssetRequestSchema,
  DRIVE_BACKUP_RETENTION,
  type DriveBackupStatus,
  type DriveLastError,
  type DriveStatus,
  KeptAssetsRequestSchema,
  type KeptItem,
  routes,
  UpdateArchiveSettingsRequestSchema,
  UpdateDriveBackupsRequestSchema,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import { type MockDb, mockId, publish } from "./db";

// The Google Drive archive's routes, following the archive module of the API, with a
// `driveState` switch covering each state of the Drive card. A restore finishes after two reads
// of the asset; "Run now" finishes at once.

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

function apiError(status: number, code: string, message: string, details?: unknown) {
  return HttpResponse.json<ApiError>(
    { error: { code, message, ...(details === undefined ? {} : { details }) } },
    { status },
  );
}

const unauthorized = () => apiError(401, "unauthorized", "Sign in to continue.");
const ownerOnly = () => apiError(403, "forbidden", "Only the owner can do this.");

export type MockDriveState =
  | "not_configured"
  | "not_connected"
  | "connected"
  | "other_environment"
  | "error"
  | "expired";

export interface MockArchive {
  driveState: MockDriveState;
  settings: ArchiveSettings;
  runs: ArchiveRun[];
  kept: KeptItem[];
  preview: ArchivePreview;
  storage: ArchiveStorage;
  /** Reads of each restoring asset so far. */
  restoreReads: Record<string, number>;
  backups: MockBackups;
}

/** Database backup copies: whether the server hands backups over, and what Drive holds. */
export interface MockBackups {
  handedOver: boolean;
  enabled: boolean;
  daily: number;
  weekly: number;
  lastCopyAt: string | null;
  /** The newest backup is not in Drive yet. */
  waiting: boolean;
  failure: DriveLastError | null;
}

const ORIGIN = "http://localhost:5176";
const ROOT = "VPS Backups/loomcast-localhost/";

export function mockArchive(overrides: Partial<MockArchive> = {}): MockArchive {
  const now = new Date().toISOString();
  return {
    driveState: "not_connected",
    settings: { ...ARCHIVE_SETTINGS_DEFAULTS, workspaceIds: null, nextRunAt: null },
    runs: [],
    kept: [],
    preview: {
      eligible: { files: 0, bytes: 0, missing: 0 },
      byWorkspace: [],
      kept: { items: 0, files: 0, bytes: 0 },
      cutoffDays: 30,
      generatedAt: now,
    },
    storage: {
      totals: { files: 0, bytes: 0 },
      byKind: ["media", "render", "studio", "other"].map((kind) => ({ kind, files: 0, bytes: 0 })),
      byWorkspace: [],
      archived: { files: 0, bytes: 0 },
      freedBytes: 0,
      firstRunAt: null,
    },
    restoreReads: {},
    backups: {
      handedOver: true,
      enabled: false,
      daily: 0,
      weekly: 0,
      lastCopyAt: null,
      waiting: true,
      failure: null,
    },
    ...overrides,
  };
}

/** One encrypted backup, about 8 MB. */
const MOCK_BACKUP_BYTES = 8_100_000;

/** The Database backups status for the mock's switches, following the api's rules. */
export function mockBackupStatus(archive: MockArchive): DriveBackupStatus {
  const b = archive.backups;
  const connected = connectedHere(archive.driveState);
  const newest = new Date();
  newest.setUTCHours(2, 30, 0, 0);
  if (newest.getTime() > Date.now()) newest.setUTCDate(newest.getUTCDate() - 1);
  const stamp = newest
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const name = `loomcast-${stamp}.dump.age`;
  const state: DriveBackupStatus["state"] = !b.handedOver
    ? "not_configured"
    : !b.enabled
      ? "off"
      : !connected
        ? "disconnected"
        : b.failure !== null
          ? "failing"
          : b.waiting
            ? "waiting"
            : "ok";
  return {
    state,
    enabled: b.enabled,
    folderPath: connected ? `${ROOT}database/` : null,
    retention: { ...DRIVE_BACKUP_RETENTION },
    newestOnServer: b.handedOver
      ? { name, backedUpAt: newest.toISOString(), bytes: MOCK_BACKUP_BYTES }
      : null,
    lastCopy:
      b.lastCopyAt === null
        ? null
        : {
            name,
            kind: "daily",
            bytes: MOCK_BACKUP_BYTES,
            backedUpAt: newest.toISOString(),
            uploadedAt: b.lastCopyAt,
            drivePath: `${ROOT}database/daily/${name}`,
          },
    inDrive: { daily: b.daily, weekly: b.weekly, bytes: (b.daily + b.weekly) * MOCK_BACKUP_BYTES },
    lastError: b.failure,
  };
}

function archiveOf(db: MockDb): MockArchive {
  db.archive ??= mockArchive();
  return db.archive;
}

/** The status the Drive card reads for the mock's `driveState`. */
export function mockDriveStatus(
  state: MockDriveState,
  archived = { files: 0, bytes: 0 },
): DriveStatus {
  const connected = {
    status: "active" as const,
    accountEmail: "owner@example.com",
    accountName: "Owner",
    rootFolderId: "folder-mock",
    rootFolderPath: ROOT,
    connectedAt: "2026-11-01T08:00:00.000Z",
    lastOkAt: new Date().toISOString(),
    lastError: null,
  };
  return {
    configured: state !== "not_configured",
    origin: ORIGIN,
    plannedRootPath: ROOT,
    connection:
      state === "connected"
        ? connected
        : state === "error" || state === "expired"
          ? {
              ...connected,
              status: "error",
              lastError: {
                code: state === "expired" ? "invalid_grant" : "drive_unavailable",
                message:
                  state === "expired"
                    ? "Google refused the stored access. Reconnect Google Drive."
                    : "Google Drive did not answer.",
                at: new Date().toISOString(),
              },
            }
          : null,
    otherEnvironments:
      state === "other_environment"
        ? [{ origin: "https://loomcast.prabhavalabs.com", accountEmail: "owner@example.com" }]
        : [],
    quota:
      state === "connected" || state === "error" || state === "expired"
        ? { limitBytes: 100_000_000_000, usageBytes: 61_400_000_000 }
        : null,
    archived,
  };
}

function connectedHere(state: MockDriveState): boolean {
  return state === "connected";
}

function finishRun(db: MockDb, run: ArchiveRun) {
  const archive = archiveOf(db);
  Object.assign(run, {
    status: "finished",
    finishedAt: new Date().toISOString(),
    archived: archive.preview.eligible.files,
    bytesFreed: archive.preview.eligible.bytes,
    scanned: archive.preview.eligible.files,
    progress: null,
  } satisfies Partial<ArchiveRun>);
  archive.storage.archived = {
    files: archive.storage.archived.files + run.archived,
    bytes: archive.storage.archived.bytes + run.bytesFreed,
  };
  archive.storage.freedBytes += run.bytesFreed;
  archive.storage.firstRunAt ??= run.startedAt;
  archive.preview = {
    ...archive.preview,
    eligible: { files: 0, bytes: 0, missing: 0 },
    byWorkspace: [],
  };
  publish(db, { type: "archive.run.updated", payload: { run: { ...run } } });
}

function newRun(trigger: ArchiveRun["trigger"]): ArchiveRun {
  return {
    id: mockId(),
    startedAt: new Date().toISOString(),
    finishedAt: null,
    mode: "live",
    trigger,
    status: "running",
    scanned: 0,
    archived: 0,
    bytesFreed: 0,
    skipped: 0,
    errors: [],
    errorCount: 0,
    progress: { done: 0, total: 0, bytesFreed: 0 },
  };
}

function findAsset(db: MockDb, id: string): AssetDetail | undefined {
  return db.assets.find((asset) => asset.id === id);
}

function discard(db: MockDb, asset: AssetDetail, deleteFromDrive: boolean) {
  const at = new Date().toISOString();
  asset.status = "discarded";
  if (asset.archive) {
    asset.archive = {
      ...asset.archive,
      discardedAt: at,
      driveDeletedAt: deleteFromDrive ? at : null,
      driveFileId: deleteFromDrive ? null : asset.archive.driveFileId,
      restore: null,
    };
  }
  const { alignment: _alignment, archive: _archive, ...listed } = asset;
  publish(db, { type: "asset.updated", payload: { asset: listed } });
}

export function createArchiveHandlers(db: MockDb) {
  const owner = () => db.user.role === "owner";
  return [
    http.get(path("drive.status"), () => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const archive = archiveOf(db);
      return HttpResponse.json(mockDriveStatus(archive.driveState, archive.storage.archived));
    }),
    http.get(path("drive.connectStart"), () => {
      if (!db.signedIn) return unauthorized();
      archiveOf(db).driveState = "connected";
      return new HttpResponse(null, {
        status: 302,
        headers: { Location: "/settings/storage?drive=connected" },
      });
    }),
    http.post(path("drive.disconnect"), () => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const archive = archiveOf(db);
      archive.driveState = "not_connected";
      return HttpResponse.json(mockDriveStatus("not_connected", archive.storage.archived));
    }),
    http.get(path("archive.settings"), () => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      return HttpResponse.json(archiveOf(db).settings);
    }),
    http.put(path("archive.updateSettings"), async ({ request }) => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const archive = archiveOf(db);
      const parsed = UpdateArchiveSettingsRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) {
        return apiError(
          400,
          "validation_failed",
          "The request is not valid.",
          parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        );
      }
      if (parsed.data.enabled && !archive.settings.enabled && !connectedHere(archive.driveState)) {
        return apiError(400, "validation_failed", "The request is not valid.", [
          { path: "enabled", message: "Connect Google Drive on this environment first." },
        ]);
      }
      const next = new Date();
      next.setUTCHours(parsed.data.runHourUtc, 0, 0, 0);
      if (next.getTime() <= Date.now()) next.setUTCDate(next.getUTCDate() + 1);
      archive.settings = {
        ...parsed.data,
        nextRunAt: parsed.data.enabled ? next.toISOString() : null,
      };
      return HttpResponse.json(archive.settings);
    }),
    http.get(path("archive.backups"), () => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      return HttpResponse.json(mockBackupStatus(archiveOf(db)));
    }),
    http.put(path("archive.updateBackups"), async ({ request }) => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const archive = archiveOf(db);
      const parsed = UpdateDriveBackupsRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) {
        return apiError(400, "validation_failed", "The request is not valid.");
      }
      if (parsed.data.enabled && !archive.backups.handedOver) {
        return apiError(400, "validation_failed", "The request is not valid.", [
          {
            path: "enabled",
            message:
              "This server's backup service doesn't hand encrypted backups over. Set BACKUP_DRIVE and BACKUP_AGE_RECIPIENT first.",
          },
        ]);
      }
      if (parsed.data.enabled && !connectedHere(archive.driveState)) {
        return apiError(400, "validation_failed", "The request is not valid.", [
          { path: "enabled", message: "Connect Google Drive on this environment first." },
        ]);
      }
      archive.backups.enabled = parsed.data.enabled;
      return HttpResponse.json(mockBackupStatus(archive));
    }),
    http.post(path("archive.syncBackups"), () => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const archive = archiveOf(db);
      const b = archive.backups;
      if (!b.enabled || !b.handedOver || !connectedHere(archive.driveState)) {
        return apiError(
          409,
          "backups_unavailable",
          "Turn on copying database backups, with Google Drive connected, first.",
        );
      }
      const before = mockBackupStatus(archive);
      if (b.waiting) {
        b.daily = Math.min(DRIVE_BACKUP_RETENTION.daily, b.daily + 1);
        b.lastCopyAt = new Date().toISOString();
        b.waiting = false;
      }
      b.failure = null;
      return HttpResponse.json(before);
    }),
    http.get(path("archive.preview"), () => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const archive = archiveOf(db);
      return HttpResponse.json({ ...archive.preview, generatedAt: new Date().toISOString() });
    }),
    http.get(path("archive.storage"), () => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      return HttpResponse.json(archiveOf(db).storage);
    }),
    http.get(path("archive.kept"), ({ request }) => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const url = new URL(request.url);
      const offset = Number(url.searchParams.get("cursor") || 0) || 0;
      const limit = Number(url.searchParams.get("limit") || 50) || 50;
      const items = archiveOf(db).kept;
      const page = items.slice(offset, offset + limit);
      return HttpResponse.json({
        items: page,
        nextCursor: offset + limit < items.length ? String(offset + limit) : null,
      });
    }),
    http.post(path("archive.keptArchive"), async ({ request }) => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const archive = archiveOf(db);
      if (!connectedHere(archive.driveState)) {
        return apiError(
          409,
          "archive_unavailable",
          "Google Drive isn't connected on this environment.",
        );
      }
      const parsed = KeptAssetsRequestSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return apiError(400, "validation_failed", "The request is not valid.");
      const run = newRun("manual");
      archive.runs.unshift(run);
      const ids = new Set(parsed.data.assetIds);
      archive.kept = archive.kept.filter((item) => !item.assetIds.some((id) => ids.has(id)));
      return HttpResponse.json(run, { status: 201 });
    }),
    http.post(path("archive.keptDelete"), async ({ request }) => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const parsed = KeptAssetsRequestSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return apiError(400, "validation_failed", "The request is not valid.");
      const archive = archiveOf(db);
      const ids = new Set(parsed.data.assetIds);
      const gone = archive.kept.filter((item) => item.assetIds.some((id) => ids.has(id)));
      archive.kept = archive.kept.filter((item) => !gone.includes(item));
      return HttpResponse.json({
        deleted: gone.flatMap((item) => item.assetIds),
        failed: [],
        bytesFreed: gone.reduce((sum, item) => sum + item.bytes, 0),
      });
    }),
    http.get(path("archive.runs"), ({ request }) => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const url = new URL(request.url);
      const pageSize = Number(url.searchParams.get("pageSize") || 10) || 10;
      const runs = archiveOf(db).runs;
      const pageCount = Math.max(1, Math.ceil(runs.length / pageSize));
      const page = Math.min(Number(url.searchParams.get("page") || 1) || 1, pageCount);
      return HttpResponse.json({
        items: runs.slice((page - 1) * pageSize, page * pageSize),
        total: runs.length,
        page,
        pageSize,
        pageCount,
      });
    }),
    http.post(path("archive.startRun"), () => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const archive = archiveOf(db);
      if (!connectedHere(archive.driveState)) {
        return apiError(
          409,
          "archive_unavailable",
          "Google Drive isn't connected on this environment.",
        );
      }
      if (archive.runs.some((run) => run.status === "running")) {
        return apiError(409, "run_in_progress", "An archive run is already going.");
      }
      const run = newRun("manual");
      archive.runs.unshift(run);
      setTimeout(() => finishRun(db, run), 0);
      return HttpResponse.json({ ...run }, { status: 201 });
    }),
    // Counts reads of a restoring asset and finishes the restore on the second, then lets the
    // item page's own handler answer.
    http.get(path("assets.get"), ({ params }) => {
      const asset = findAsset(db, String(params.id));
      const state = asset?.archive?.restore?.state;
      if (!asset?.archive || (state !== "queued" && state !== "running")) return undefined;
      const archive = archiveOf(db);
      const reads = (archive.restoreReads[asset.id] ?? 0) + 1;
      archive.restoreReads[asset.id] = reads;
      if (reads === 1) {
        asset.archive = {
          ...asset.archive,
          restore: { state: "running", bytesDone: Math.round(asset.bytes / 2), error: null },
        };
      } else {
        asset.status = "ready";
        asset.archive = { ...asset.archive, restore: null, restoredAt: new Date().toISOString() };
      }
      return undefined;
    }),
    http.post(path("assets.restore"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const asset = findAsset(db, String(params.id));
      if (!asset) return apiError(404, "not_found", "No asset has that id.");
      if (asset.status !== "archived" || !asset.archive) {
        return apiError(409, "not_archived", "This file is not in Google Drive.");
      }
      if (!asset.archive.available) {
        return apiError(
          409,
          "archive_unavailable",
          "Google Drive isn't connected on this environment.",
        );
      }
      if (asset.archive.restore && asset.archive.restore.state !== "failed") {
        return apiError(409, "restore_in_progress", "This file is already being restored.");
      }
      asset.archive = {
        ...asset.archive,
        restore: { state: "queued", bytesDone: null, error: null },
      };
      archiveOf(db).restoreReads[asset.id] = 0;
      return HttpResponse.json(asset);
    }),
    http.post(path("assets.discard"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const asset = findAsset(db, String(params.id));
      if (!asset) return apiError(404, "not_found", "No asset has that id.");
      if (asset.status !== "archived")
        return apiError(409, "not_archived", "No archived file to discard.");
      const input = DiscardAssetRequestSchema.parse(await request.json().catch(() => ({})));
      if (input.deleteFromDrive && !asset.archive?.available) {
        return apiError(
          409,
          "archive_unavailable",
          "Google Drive isn't connected on this environment.",
        );
      }
      discard(db, asset, input.deleteFromDrive);
      return HttpResponse.json(asset);
    }),
    http.post(path("content.discardMedia"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      if (!owner()) return ownerOnly();
      const input = DiscardAssetRequestSchema.parse(await request.json().catch(() => ({})));
      const archived = db.assets.filter(
        (asset) => asset.itemId === String(params.id) && asset.status === "archived",
      );
      if (archived.length === 0)
        return apiError(409, "not_archived", "This item has no archived media.");
      for (const asset of archived) discard(db, asset, input.deleteFromDrive);
      return HttpResponse.json({ items: archived });
    }),
    http.head(path("assets.download"), ({ params }) => {
      const asset = findAsset(db, String(params.id));
      if (!asset) return new HttpResponse(null, { status: 404 });
      if (asset.status === "archived" && !asset.archive?.available) {
        return new HttpResponse(null, { status: 409 });
      }
      return new HttpResponse(null, {
        status: 200,
        headers: { "Content-Length": String(asset.bytes) },
      });
    }),
    http.get(path("assets.download"), ({ params }) => {
      const asset = findAsset(db, String(params.id));
      if (!asset) return apiError(404, "not_found", "No asset has that id.");
      return new HttpResponse(new Uint8Array(16), {
        headers: {
          "Content-Type": asset.mime,
          "Content-Disposition": `attachment; filename="${asset.filename}"`,
        },
      });
    }),
  ];
}
