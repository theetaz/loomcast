import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import {
  ARCHIVE_RUN_ERRORS_CAP,
  ARCHIVE_SETTINGS_DEFAULTS,
  type ArchiveError,
  type ArchivePreview,
  type ArchiveRun,
  type ArchiveRunError,
  type ArchiveRunMode,
  type ArchiveRunTrigger,
  type ArchiveSettings,
  type ArchiveStorage,
  type AssetDetail,
  type KeptDeleteResponse,
  type KeptItem,
  type KeptPage,
  type KeptQuery,
  type OffsetPage,
  type Platform,
  slugify,
  type UpdateArchiveSettingsRequest,
} from "@loomcast/contracts";
import {
  type ArchiveRunRow,
  type ArchiveUsageRow,
  type AssetArchiveRow,
  type AssetRow,
  archiveRuns,
  archiveSettings,
  assetArchives,
  assets,
  channels,
  contentItems,
  contentVersions,
  type Database,
  driveFolders,
  scheduledPosts,
  scheduledTasks,
  selectArchiveUsage,
  series,
  workspaces,
} from "@loomcast/db";
import { and, count, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { audit } from "../../lib/audit";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import { afterCommit, transaction } from "../../lib/db";
import { HttpError, notFound, validationFailed } from "../../lib/errors";
import type { Logger } from "../../lib/logger";
import { MIME_EXTENSIONS, type Storage } from "../../lib/storage";
import { toAsset, toAssetDetail } from "../assets/mappers";
import type { AssetActor, AssetsService } from "../assets/service";
import { itemPreviewSql } from "../content/mappers";
import type { Scheduler } from "../scheduler/scheduler";
import type { DriveConnections, UsableConnection } from "./connection";
import { archivesOf } from "./detail";
import { DriveApiError, type DriveClient } from "./drive-client";
import {
  type ArchiveGroup,
  type ArchivePolicy,
  chosenGroups,
  classify,
  DAY_MS,
  isKeptAsset,
} from "./eligibility";
import type { ThumbnailMaker } from "./thumbnail";

// The archive: moving old post videos to the owner's Google Drive, restoring them, discarding
// them and reporting on what the server holds. A file leaves the server only after Drive reports
// the same MD5 and size as the bytes read from the server, and only once every asset sharing its
// stored object is archived.

const GB = 1_000_000_000;

/** A run saves its counts at most this often (and after the last file). */
const PROGRESS_WRITE_MS = 2_000;

/** A restore records its bytes at most this often. */
const RESTORE_PROGRESS_MS = 2_000;

/** HEAD requests the preview sends at once to find files missing from this server. */
const HEAD_CONCURRENCY = 8;

export const archiveUnavailable = () =>
  new HttpError(409, "archive_unavailable", "Google Drive isn't connected on this environment.");

export interface ArchiveServiceDeps {
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  storage: Storage;
  assets: AssetsService;
  scheduler: Scheduler;
  connections: DriveConnections;
  client: DriveClient;
  thumbnails: ThumbnailMaker;
  /** Resumable upload chunk size; tests use small chunks. */
  chunkBytes?: number;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
}

export interface StoredSettings {
  enabled: boolean;
  afterDays: number;
  minBytes: number;
  runHourUtc: number;
  maxGbPerRun: number;
  publicCopyTtlDays: number;
  workspaceIds: string[] | null;
}

/** The next scheduled run: today at the UTC run hour when it is ahead and no run happened yet. */
export function nextArchiveRunAt(now: Date, runHourUtc: number, ranToday: boolean): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const at = today + runHourUtc * 60 * 60_000;
  return ranToday || at <= now.getTime() ? new Date(at + DAY_MS) : new Date(at);
}

function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** `2026-11-03` in UTC. */
function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function toArchiveRun(row: ArchiveRunRow): ArchiveRun {
  return {
    id: row.id,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    mode: row.mode,
    trigger: row.trigger,
    status: row.status,
    scanned: row.scanned,
    archived: row.archived,
    bytesFreed: row.bytesFreed,
    skipped: row.skipped,
    errors: row.errors,
    errorCount: row.errorCount,
    progress: row.status === "running" ? row.progress : null,
  };
}

/** The file extension of an archived file: its own, else its MIME type's. */
function extensionOf(row: Pick<AssetRow, "filename" | "mime">): string {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(row.filename);
  return (
    match?.[1]?.toLowerCase() ??
    (MIME_EXTENSIONS as Readonly<Record<string, string>>)[row.mime] ??
    "bin"
  );
}

interface Names {
  workspaceSlug: string;
  workspaceName: string;
  itemTitle: string | null;
  posterAssetId: string | null;
  createdBy: string;
}

type GroupOutcome =
  | { ok: true; bytes: number; warnings: ArchiveRunError[] }
  | { ok: false; error: ArchiveRunError; skipped: boolean };

class ArchiveStepError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type ArchiveService = ReturnType<typeof createArchiveService>;

export function createArchiveService(deps: ArchiveServiceDeps) {
  const { db, bus, clock, storage, connections, client } = deps;
  const log = deps.logger.child({ module: "archive" });
  const doFetch = deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const environment = connections.environment;

  function publishRun(row: ArchiveRunRow): void {
    bus.publish({ type: "archive.run.updated", payload: { run: toArchiveRun(row) } });
  }

  function publishAssets(executor: Database | Parameters<typeof afterCommit>[0], rows: AssetRow[]) {
    for (const row of rows) {
      afterCommit(executor, () =>
        bus.publish({ type: "asset.updated", payload: { asset: toAsset(row) } }),
      );
    }
  }

  // ---------------------------------------------------------------- settings

  async function loadSettings(): Promise<StoredSettings> {
    const [row] = await db.select().from(archiveSettings).where(eq(archiveSettings.id, 1));
    if (row === undefined) {
      return { ...ARCHIVE_SETTINGS_DEFAULTS, workspaceIds: null };
    }
    return {
      enabled: row.enabled,
      afterDays: row.afterDays,
      minBytes: row.minBytes,
      runHourUtc: row.runHourUtc,
      maxGbPerRun: row.maxGbPerRun,
      publicCopyTtlDays: row.publicCopyTtlDays,
      workspaceIds: row.workspaceIds,
    };
  }

  async function ranToday(now: Date): Promise<boolean> {
    const [row] = await db
      .select({ id: archiveRuns.id })
      .from(archiveRuns)
      .where(
        and(eq(archiveRuns.trigger, "schedule"), gte(archiveRuns.startedAt, startOfUtcDay(now))),
      )
      .limit(1);
    return row !== undefined;
  }

  async function settingsView(stored: StoredSettings): Promise<ArchiveSettings> {
    const now = clock.now();
    return {
      ...stored,
      nextRunAt: stored.enabled
        ? nextArchiveRunAt(now, stored.runHourUtc, await ranToday(now)).toISOString()
        : null,
    };
  }

  function policyOf(stored: StoredSettings): ArchivePolicy {
    return {
      now: clock.now(),
      afterDays: stored.afterDays,
      minBytes: stored.minBytes,
      workspaceIds: stored.workspaceIds,
    };
  }

  // ---------------------------------------------------------------- lookups

  async function namesOf(itemIds: readonly string[], workspaceIds: readonly string[]) {
    const items = new Map<string, { title: string; posterAssetId: string | null }>();
    if (itemIds.length > 0) {
      const rows = await db
        .select({
          id: contentItems.id,
          title: contentItems.title,
          posterAssetId: contentVersions.posterAssetId,
        })
        .from(contentItems)
        .innerJoin(contentVersions, eq(contentVersions.id, contentItems.currentVersionId))
        .where(inArray(contentItems.id, [...itemIds]));
      for (const row of rows) {
        items.set(row.id, { title: row.title, posterAssetId: row.posterAssetId });
      }
    }
    const spaces = new Map<string, { slug: string; name: string; createdBy: string }>();
    if (workspaceIds.length > 0) {
      const rows = await db
        .select({
          id: workspaces.id,
          slug: workspaces.slug,
          name: workspaces.name,
          createdBy: workspaces.createdBy,
        })
        .from(workspaces)
        .where(inArray(workspaces.id, [...workspaceIds]));
      for (const row of rows) {
        spaces.set(row.id, { slug: row.slug, name: row.name, createdBy: row.createdBy });
      }
    }
    return (row: Pick<ArchiveUsageRow, "itemId" | "workspaceId">): Names => {
      const item = row.itemId === null ? undefined : items.get(row.itemId);
      const space = spaces.get(row.workspaceId);
      return {
        workspaceSlug: space?.slug ?? row.workspaceId.slice(0, 8),
        workspaceName: space?.name ?? "",
        itemTitle: item?.title ?? null,
        posterAssetId: item?.posterAssetId ?? null,
        createdBy: space?.createdBy ?? "",
      };
    };
  }

  function runError(
    code: string,
    message: string,
    row?: Pick<ArchiveUsageRow, "id" | "itemId" | "filename">,
    names?: Names,
  ): ArchiveRunError {
    return {
      code,
      message: message.slice(0, 500),
      ...(row === undefined ? {} : { assetId: row.id, filename: row.filename }),
      ...(row?.itemId ? { itemId: row.itemId } : {}),
      ...(names?.itemTitle ? { itemTitle: names.itemTitle } : {}),
      ...(names?.workspaceName ? { workspaceName: names.workspaceName } : {}),
    };
  }

  // ---------------------------------------------------------------- runs

  /** Marks running runs whose task is gone (it died or was dropped) as failed. */
  async function recoverOrphans(): Promise<void> {
    const running = await db.select().from(archiveRuns).where(eq(archiveRuns.status, "running"));
    for (const run of running) {
      const [task] = await db
        .select({ id: scheduledTasks.id })
        .from(scheduledTasks)
        .where(
          and(
            eq(scheduledTasks.kind, "archive.run"),
            sql`${scheduledTasks.payload} ->> 'runId' = ${run.id}`,
            inArray(scheduledTasks.status, ["pending", "running"]),
          ),
        )
        .limit(1);
      if (task !== undefined) {
        continue;
      }
      const errors = [
        ...run.errors,
        { code: "interrupted", message: "The run stopped before it finished." },
      ].slice(0, ARCHIVE_RUN_ERRORS_CAP);
      const [failed] = await db
        .update(archiveRuns)
        .set({
          status: "failed",
          finishedAt: clock.now(),
          errors,
          errorCount: run.errorCount + 1,
        })
        .where(and(eq(archiveRuns.id, run.id), eq(archiveRuns.status, "running")))
        .returning();
      if (failed !== undefined) {
        log.warn({ runId: run.id }, "archive run had no task left; marked failed");
        publishRun(failed);
      }
    }
  }

  async function startRun(input: {
    mode: ArchiveRunMode;
    trigger: ArchiveRunTrigger;
    assetIds?: string[] | null;
    userId: string | null;
  }): Promise<ArchiveRunRow> {
    await recoverOrphans();
    if (input.mode === "live" && (await connections.usable()) === null) {
      throw archiveUnavailable();
    }
    let row: ArchiveRunRow | undefined;
    try {
      row = await transaction(db, async (tx) => {
        const [created] = await tx
          .insert(archiveRuns)
          .values({
            mode: input.mode,
            trigger: input.trigger,
            status: "running",
            assetIds: input.assetIds ?? null,
            startedBy: input.userId,
            startedAt: clock.now(),
            progress: { done: 0, total: 0, bytesFreed: 0 },
          })
          .returning();
        if (created === undefined) {
          throw new Error("archive run was not inserted");
        }
        await deps.scheduler.enqueue(
          tx,
          "archive.run",
          { runId: created.id },
          { dedupeKey: `archive.run:${created.id}` },
        );
        if (input.userId !== null) {
          await audit(tx, {
            actorKind: "user",
            actorId: input.userId,
            action: "archive.run.started",
            targetType: "archive_run",
            targetId: created.id,
            data: { mode: input.mode, assets: input.assetIds?.length ?? null },
          });
        }
        return created;
      });
    } catch (error) {
      if (
        (error as { code?: unknown; cause?: { code?: unknown } }).code === "23505" ||
        (error as { cause?: { code?: unknown } }).cause?.code === "23505"
      ) {
        throw new HttpError(409, "run_in_progress", "An archive run is already going.");
      }
      throw error;
    }
    publishRun(row);
    return row;
  }

  async function finishRun(
    id: string,
    values: Partial<typeof archiveRuns.$inferInsert>,
  ): Promise<ArchiveRunRow | null> {
    const [row] = await db
      .update(archiveRuns)
      .set({ finishedAt: clock.now(), progress: null, ...values })
      .where(and(eq(archiveRuns.id, id), eq(archiveRuns.status, "running")))
      .returning();
    if (row !== undefined) {
      publishRun(row);
    }
    return row ?? null;
  }

  /** The hourly check: starts today's scheduled run once the run hour has come. */
  async function sweep(): Promise<void> {
    await recoverOrphans();
    const stored = await loadSettings();
    const now = clock.now();
    if (!stored.enabled || now.getUTCHours() < stored.runHourUtc || (await ranToday(now))) {
      return;
    }
    if ((await connections.usable()) === null) {
      // Recorded once a day, so the owner sees why nothing moved.
      const [row] = await db
        .insert(archiveRuns)
        .values({
          mode: "live",
          trigger: "schedule",
          status: "skipped",
          startedAt: now,
          finishedAt: now,
          errors: [
            {
              code: "archive_unavailable",
              message: "Google Drive isn't connected on this environment.",
            },
          ],
          errorCount: 1,
        })
        .returning();
      if (row !== undefined) {
        publishRun(row);
      }
      return;
    }
    try {
      await startRun({ mode: "live", trigger: "schedule", userId: null });
    } catch (error) {
      if (error instanceof HttpError && error.code === "run_in_progress") {
        log.info("an archive run is already going; the scheduled run waits for tomorrow");
        return;
      }
      throw error;
    }
  }

  /** The archive thumbnail: the item's poster, else a WebP frame of the video. */
  async function thumbnailFor(
    group: ArchiveGroup,
    names: Names,
    signal: AbortSignal | undefined,
  ): Promise<{ assetId: string | null; warning: ArchiveRunError | null }> {
    const primary = group.primary;
    if (names.posterAssetId !== null) {
      const [poster] = await db
        .select({ id: assets.id })
        .from(assets)
        .where(and(eq(assets.id, names.posterAssetId), eq(assets.status, "ready")));
      if (poster !== undefined) {
        return { assetId: poster.id, warning: null };
      }
    }
    if (primary.itemId === null || names.createdBy === "") {
      return { assetId: null, warning: null };
    }
    const still = primary.mime.startsWith("image/");
    try {
      const { url } = await storage.presignGet({ key: group.storageKey });
      const made = await deps.thumbnails({
        url,
        durationMs: primary.durationMs,
        still,
        ...(signal === undefined ? {} : { signal }),
      });
      if (!made.ok) {
        return {
          assetId: null,
          warning: runError(
            "thumbnail_skipped",
            made.reason === "ffmpeg_missing"
              ? "No thumbnail was made: ffmpeg is not installed."
              : "No thumbnail was made: the video could not be read.",
            primary,
            names,
          ),
        };
      }
      const actor: AssetActor = { kind: "user", id: names.createdBy, userId: names.createdBy };
      const sha256 = createHash("sha256").update(made.webp).digest("hex");
      const base = primary.filename.replace(/\.[^.]*$/, "").slice(0, 200) || "video";
      const { asset, upload } = await deps.assets.createUpload(
        {
          workspaceId: primary.workspaceId,
          itemId: primary.itemId,
          kind: "frame",
          filename: `${base}-thumbnail.webp`,
          mime: "image/webp",
          bytes: made.webp.byteLength,
          sha256,
        },
        actor,
      );
      if (upload !== null) {
        const put = await doFetch(upload.url, {
          method: upload.method,
          headers: upload.headers,
          body: made.webp,
        });
        await put.body?.cancel();
        if (!put.ok) {
          throw new Error(`thumbnail upload answered ${put.status}`);
        }
      }
      const finalized =
        asset.status === "ready" ? asset : await deps.assets.finalize(asset.id, {}, actor);
      if (finalized?.status !== "ready") {
        throw new Error("thumbnail upload was not verified");
      }
      await db
        .update(assets)
        .set({
          meta: sql`${assets.meta} || ${JSON.stringify({ archiveThumbnailFor: primary.id })}::jsonb`,
        })
        .where(eq(assets.id, finalized.id));
      return { assetId: finalized.id, warning: null };
    } catch (error) {
      log.warn({ err: error, assetId: primary.id }, "archive thumbnail not stored");
      return {
        assetId: null,
        warning: runError("thumbnail_skipped", "No thumbnail was stored.", primary, names),
      };
    }
  }

  /** A Drive file of an earlier archive of the group that still matches, to reuse it. */
  async function reusableFile(
    connection: UsableConnection,
    group: ArchiveGroup,
  ): Promise<AssetArchiveRow | null> {
    const rows = await db
      .select()
      .from(assetArchives)
      .where(
        and(
          inArray(
            assetArchives.assetId,
            group.members.map((member) => member.id),
          ),
          isNull(assetArchives.driveDeletedAt),
          eq(assetArchives.origin, environment.origin),
        ),
      );
    for (const row of rows) {
      if (row.bytes !== group.bytes) continue;
      const file = await connection.withToken((token) => client.getFile(token, row.driveFileId));
      if (
        file !== null &&
        !file.trashed &&
        file.md5Checksum === row.md5 &&
        file.size === group.bytes
      ) {
        return row;
      }
    }
    return null;
  }

  /** Deletes a Drive file, but only once its parents lead to this environment's root folder. */
  async function deleteDriveFile(connection: UsableConnection, fileId: string): Promise<void> {
    const inside = await connection.withToken((token) =>
      client.isInsideFolder(token, fileId, connection.row.rootFolderId),
    );
    if (!inside) {
      throw new HttpError(
        409,
        "outside_root",
        "The file is outside this environment's Drive folder, so Loomcast won't delete it.",
      );
    }
    await connection.withToken((token) => client.deleteFile(token, fileId));
  }

  async function uploadGroup(
    connection: UsableConnection,
    group: ArchiveGroup,
    names: Names,
    signal: AbortSignal | undefined,
  ): Promise<{ fileId: string; md5: string; path: string }> {
    const primary = group.primary;
    const dated = group.datedAt ?? clock.now();
    const day = isoDay(dated);
    const folders = ["media", names.workspaceSlug, day.slice(0, 4), day.slice(0, 7)];
    const itemSlug = slugify(names.itemTitle ?? primary.filename.replace(/\.[^.]*$/, ""), 60);
    const name = `${day}_${itemSlug || "item"}_${primary.id.slice(0, 8)}.${extensionOf(primary)}`;

    const attempt = async () => {
      const parent = await connections.ensureFolder(connection, folders);
      // A fresh stream for every try: a refused token starts the upload over.
      return connection.withToken(async (token) => {
        const stream = await storage.getStream(group.storageKey);
        try {
          return await client.upload(token, {
            name,
            parentId: parent,
            mime: primary.mime,
            size: group.bytes,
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
      file.size === group.bytes &&
      uploaded.bytes === group.bytes;
    if (!matches) {
      await deleteDriveFile(connection, uploaded.id).catch((error: unknown) => {
        log.error({ err: error, assetId: primary.id }, "could not delete a mismatched Drive copy");
      });
      throw new ArchiveStepError(
        "md5_mismatch",
        "The copy in Drive didn't match, so the file was kept on the server.",
      );
    }
    return {
      fileId: uploaded.id,
      md5: uploaded.md5,
      path: `${connection.row.rootFolderPath.replace(/\/+$/, "")}/${folders.join("/")}/${name}`,
    };
  }

  async function archiveGroup(
    connection: UsableConnection,
    group: ArchiveGroup,
    runId: string,
    names: Names,
    signal: AbortSignal | undefined,
  ): Promise<GroupOutcome> {
    const primary = group.primary;
    const fail = (code: string, message: string, skipped = false): GroupOutcome => ({
      ok: false,
      error: runError(code, message, primary, names),
      skipped,
    });
    const stored = await storage.head(group.storageKey);
    if (stored === null) {
      return fail("object_missing", "The file isn't on this server.", true);
    }
    if (stored.bytes !== group.bytes) {
      return fail("size_mismatch", "The file on this server has another size than its record.");
    }

    let copy: { fileId: string; md5: string; path: string };
    try {
      const reused = await reusableFile(connection, group);
      copy =
        reused === null
          ? await uploadGroup(connection, group, names, signal)
          : { fileId: reused.driveFileId, md5: reused.md5, path: reused.drivePath };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof ArchiveStepError) return fail(error.code, error.message);
      if (error instanceof DriveApiError) {
        const code =
          error.code === "drive_quota"
            ? "drive_quota"
            : error.code === "invalid_grant"
              ? "invalid_grant"
              : "drive_unavailable";
        return fail(code, error.message);
      }
      log.error({ err: error, assetId: primary.id }, "archive upload failed");
      return fail("upload_failed", "The upload to Google Drive failed.");
    }

    const thumbnail = await thumbnailFor(group, names, signal);
    const ready = group.members.filter((member) => member.status === "ready");
    const now = clock.now();
    let changed: AssetRow[];
    try {
      changed = await transaction(db, async (tx) => {
        const updated = await tx
          .update(assets)
          .set({ status: "archived" })
          .where(
            and(
              inArray(
                assets.id,
                ready.map((member) => member.id),
              ),
              eq(assets.status, "ready"),
            ),
          )
          .returning();
        if (updated.length !== ready.length) {
          throw new ArchiveStepError("changed", "The file changed while it was archived.");
        }
        for (const member of ready) {
          const values = {
            connectionId: connection.row.id,
            origin: environment.origin,
            driveFileId: copy.fileId,
            drivePath: copy.path,
            md5: copy.md5,
            bytes: group.bytes,
            thumbnailAssetId: thumbnail.assetId,
            archivedAt: now,
            archivedByRun: runId,
            discardedAt: null,
            driveDeletedAt: null,
            restoreStatus: null,
            restoreBytesDone: null,
            restoreError: null,
          };
          await tx
            .insert(assetArchives)
            .values({ assetId: member.id, ...values })
            .onConflictDoUpdate({ target: assetArchives.assetId, set: values });
        }
        publishAssets(tx, updated);
        return updated;
      });
    } catch (error) {
      if (error instanceof ArchiveStepError) {
        return fail(error.code, error.message);
      }
      throw error;
    }

    // The object goes only once every asset sharing it is archived (or discarded).
    const [left] = await db
      .select({ n: count() })
      .from(assets)
      .where(
        and(
          eq(assets.storageKey, group.storageKey),
          sql`${assets.status}::text not in ('archived', 'discarded')`,
        ),
      );
    if ((left?.n ?? 0) > 0) {
      log.warn({ assetId: primary.id }, "archived, but another asset still holds the object");
      return {
        ok: true,
        bytes: 0,
        warnings: thumbnail.warning === null ? [] : [thumbnail.warning],
      };
    }
    try {
      await storage.delete(group.storageKey);
    } catch (error) {
      log.error({ err: error, assetId: primary.id }, "archived, but the object was not deleted");
      return fail("delete_failed", "Archived, but the file could not be deleted from this server.");
    }
    log.info({ assetIds: changed.map((row) => row.id), bytes: group.bytes }, "archived to Drive");
    return {
      ok: true,
      bytes: group.bytes,
      warnings: thumbnail.warning === null ? [] : [thumbnail.warning],
    };
  }

  /** Deletes public-bucket transfer copies (`p/`) older than the TTL. Returns the bytes freed. */
  async function sweepPublic(ttlDays: number, signal: AbortSignal | undefined): Promise<number> {
    const cutoff = clock.now().getTime() - ttlDays * DAY_MS;
    let token: string | null = null;
    let freed = 0;
    do {
      if (signal?.aborted) break;
      const page = await storage.listPublic("p/", token);
      for (const object of page.objects) {
        if (object.lastModified.getTime() > cutoff) continue;
        await storage.deletePublic(object.key);
        freed += object.bytes;
      }
      token = page.nextToken;
    } while (token !== null);
    return freed;
  }

  /** Carries out run `runId`. Resumable: files archived before an interruption stay archived. */
  async function executeRun(runId: string, signal?: AbortSignal): Promise<void> {
    const [run] = await db.select().from(archiveRuns).where(eq(archiveRuns.id, runId));
    if (run === undefined || run.status !== "running") {
      return;
    }
    const stored = await loadSettings();
    const connection = run.mode === "live" ? await connections.usable() : null;
    if (run.mode === "live" && connection === null) {
      await finishRun(run.id, {
        status: "skipped",
        errors: [
          {
            code: "archive_unavailable",
            message: "Google Drive isn't connected on this environment.",
          },
        ],
        errorCount: 1,
      });
      return;
    }

    const chosen = run.assetIds;
    const rows = await selectArchiveUsage(
      db,
      chosen === null ? { workspaceIds: stored.workspaceIds } : { assetIds: chosen },
    );
    const errors: ArchiveRunError[] = [...run.errors];
    let errorCount = run.errorCount;
    const addError = (error: ArchiveRunError) => {
      errorCount += 1;
      if (errors.length < ARCHIVE_RUN_ERRORS_CAP) errors.push(error);
    };
    let groups: ArchiveGroup[];
    if (chosen === null) {
      groups = classify(rows, policyOf(stored)).eligible;
    } else {
      const picked = chosenGroups(rows, chosen);
      groups = picked.groups;
      for (const refused of picked.refused) {
        addError({ ...refused });
      }
    }
    const cap = stored.maxGbPerRun * GB;
    const selected: ArchiveGroup[] = [];
    let planned = 0;
    for (const group of groups) {
      if (chosen === null && planned > 0 && planned + group.bytes > cap) continue;
      selected.push(group);
      planned += group.bytes;
    }
    const names = await namesOf(
      [
        ...new Set(
          selected.flatMap((group) =>
            group.primary.itemId === null ? [] : [group.primary.itemId],
          ),
        ),
      ],
      [...new Set(selected.map((group) => group.workspaceId))],
    );

    let archived = run.archived;
    let bytesFreed = run.bytesFreed;
    let skipped = run.skipped;
    let done = 0;
    const scanned = rows.filter((row) => row.status === "ready").length;
    let lastWrite = 0;
    const save = async (force: boolean) => {
      const now = Date.now();
      if (!force && now - lastWrite < PROGRESS_WRITE_MS) return;
      lastWrite = now;
      const [row] = await db
        .update(archiveRuns)
        .set({
          scanned,
          archived,
          bytesFreed,
          skipped,
          errors,
          errorCount,
          progress: { done, total: selected.length, bytesFreed },
        })
        .where(and(eq(archiveRuns.id, run.id), eq(archiveRuns.status, "running")))
        .returning();
      if (row !== undefined) publishRun(row);
    };
    await save(true);

    try {
      for (const group of selected) {
        signal?.throwIfAborted();
        if (run.mode === "dry_run" || connection === null) {
          archived += 1;
          bytesFreed += group.bytes;
        } else {
          const outcome = await archiveGroup(
            connection,
            group,
            run.id,
            names(group.primary),
            signal,
          );
          if (outcome.ok) {
            archived += 1;
            bytesFreed += outcome.bytes;
            for (const warning of outcome.warnings) addError(warning);
          } else {
            if (outcome.skipped) skipped += 1;
            addError(outcome.error);
            if (outcome.error.code === "invalid_grant" || outcome.error.code === "drive_quota") {
              // Nothing else can go until the owner reconnects or frees space.
              done += 1;
              await save(true);
              await finishRun(run.id, {
                status: "failed",
                scanned,
                archived,
                bytesFreed,
                skipped,
                errors,
                errorCount,
              });
              return;
            }
          }
        }
        done += 1;
        await save(false);
      }
      if (run.mode === "live" && chosen === null) {
        try {
          bytesFreed += await sweepPublic(stored.publicCopyTtlDays, signal);
        } catch (error) {
          if (signal?.aborted) throw error;
          log.warn({ err: error }, "public copy sweep failed");
          addError({ code: "sweep_failed", message: "Old public copies could not be deleted." });
        }
      }
    } catch (error) {
      if (signal?.aborted) {
        await save(true);
        throw error;
      }
      addError({ code: "run_failed", message: "The run stopped on an unexpected error." });
      log.error({ err: error, runId: run.id }, "archive run failed");
      await finishRun(run.id, {
        status: "failed",
        scanned,
        archived,
        bytesFreed,
        skipped,
        errors,
        errorCount,
      });
      return;
    }
    await finishRun(run.id, {
      status: "finished",
      scanned,
      archived,
      bytesFreed,
      skipped,
      errors,
      errorCount,
    });
  }

  // ---------------------------------------------------------------- reports

  async function headMissing(groups: readonly ArchiveGroup[]): Promise<number> {
    if (!storage.configured) return groups.length;
    let missing = 0;
    let index = 0;
    const worker = async () => {
      while (index < groups.length) {
        const group = groups[index];
        index += 1;
        if (group === undefined) continue;
        try {
          if ((await storage.head(group.storageKey)) === null) missing += 1;
        } catch {
          missing += 1;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(HEAD_CONCURRENCY, groups.length) }, worker));
    return missing;
  }

  async function preview(): Promise<ArchivePreview> {
    const stored = await loadSettings();
    const rows = await selectArchiveUsage(db, { workspaceIds: stored.workspaceIds });
    const { eligible, kept } = classify(rows, policyOf(stored));
    const byWorkspace = new Map<string, { files: number; bytes: number }>();
    for (const group of eligible) {
      const entry = byWorkspace.get(group.workspaceId) ?? { files: 0, bytes: 0 };
      entry.files += 1;
      entry.bytes += group.bytes;
      byWorkspace.set(group.workspaceId, entry);
    }
    return {
      eligible: {
        files: eligible.length,
        bytes: eligible.reduce((sum, group) => sum + group.bytes, 0),
        missing: await headMissing(eligible),
      },
      byWorkspace: [...byWorkspace].map(([workspaceId, totals]) => ({ workspaceId, ...totals })),
      kept: {
        items: new Set(kept.map((row) => row.itemId)).size,
        files: kept.length,
        bytes: kept.reduce((sum, row) => sum + row.bytes, 0),
      },
      cutoffDays: stored.afterDays,
      generatedAt: clock.now().toISOString(),
    };
  }

  async function keptPage(query: KeptQuery): Promise<KeptPage> {
    const stored = await loadSettings();
    const rows = await selectArchiveUsage(db, { workspaceIds: stored.workspaceIds });
    const kept = classify(rows, policyOf(stored)).kept;
    const byItem = new Map<string, ArchiveUsageRow[]>();
    for (const row of kept) {
      if (row.itemId === null) continue;
      const list = byItem.get(row.itemId) ?? [];
      list.push(row);
      byItem.set(row.itemId, list);
    }
    const itemIds = [...byItem.keys()];
    if (itemIds.length === 0) return { items: [], nextCursor: null };
    const items = await db
      .select({
        id: contentItems.id,
        workspaceId: contentItems.workspaceId,
        title: contentItems.title,
        seriesName: series.name,
        workspaceName: workspaces.name,
        preview: itemPreviewSql,
      })
      .from(contentItems)
      .innerJoin(contentVersions, eq(contentVersions.id, contentItems.currentVersionId))
      .innerJoin(workspaces, eq(workspaces.id, contentItems.workspaceId))
      .leftJoin(series, eq(series.id, contentItems.seriesId))
      .where(inArray(contentItems.id, itemIds));
    const posts = await db
      .select({
        itemId: scheduledPosts.itemId,
        platform: channels.platform,
        status: scheduledPosts.status,
        scheduledAt: scheduledPosts.scheduledAt,
      })
      .from(scheduledPosts)
      .innerJoin(channels, eq(channels.id, scheduledPosts.channelId))
      .where(
        and(
          inArray(scheduledPosts.itemId, itemIds),
          inArray(scheduledPosts.status, ["failed", "missed", "cancelled"]),
        ),
      )
      .orderBy(desc(scheduledPosts.scheduledAt));
    const postsByItem = new Map<string, KeptItem["posts"]>();
    for (const post of posts) {
      const list = postsByItem.get(post.itemId) ?? [];
      list.push({
        platform: post.platform as Platform,
        status: post.status as KeptItem["posts"][number]["status"],
        scheduledAt: post.scheduledAt.toISOString(),
      });
      postsByItem.set(post.itemId, list);
    }
    const all: (KeptItem & { workspaceName: string; lastTry: number })[] = items.map((item) => {
      const assetRows = byItem.get(item.id) ?? [];
      const itemPosts = postsByItem.get(item.id) ?? [];
      return {
        itemId: item.id,
        workspaceId: item.workspaceId,
        title: item.title,
        seriesName: item.seriesName,
        preview: item.preview,
        assetIds: assetRows.map((row) => row.id),
        files: assetRows.length,
        bytes: assetRows.reduce((sum, row) => sum + row.bytes, 0),
        posts: itemPosts,
        workspaceName: item.workspaceName,
        lastTry: Math.max(0, ...assetRows.map((row) => row.lastScheduledAt?.getTime() ?? 0)),
      };
    });
    all.sort(
      (a, b) =>
        a.workspaceName.localeCompare(b.workspaceName) ||
        a.workspaceId.localeCompare(b.workspaceId) ||
        b.lastTry - a.lastTry ||
        a.itemId.localeCompare(b.itemId),
    );
    const offset = query.cursor === undefined ? 0 : decodeCursor(query.cursor);
    const limit = query.limit ?? 50;
    const page = all.slice(offset, offset + limit);
    return {
      items: page.map(({ workspaceName: _w, lastTry: _l, ...item }) => item),
      nextCursor: offset + limit < all.length ? encodeCursor(offset + limit) : null,
    };
  }

  async function storageTotals(): Promise<ArchiveStorage> {
    const stored = await loadSettings();
    // One row per stored object: assets sharing an object count once.
    const onServer = await db.execute<{
      kind: string;
      workspace_id: string;
      files: number;
      bytes: string;
    }>(sql`
      select kind, workspace_id, count(*)::int as files, coalesce(sum(bytes), 0)::bigint as bytes
      from (
        select distinct on (storage_key) kind, workspace_id, bytes from assets
        where status = 'ready'
        order by storage_key, created_at
      ) objects
      group by kind, workspace_id
    `);
    const inDrive = await db.execute<{ workspace_id: string; files: number; bytes: string }>(sql`
      select workspace_id, count(*)::int as files, coalesce(sum(bytes), 0)::bigint as bytes
      from (
        select distinct on (storage_key) workspace_id, bytes from assets
        where status::text = 'archived'
        order by storage_key, created_at
      ) objects
      group by workspace_id
    `);
    const runs = await db
      .select({
        freed: sql<string>`coalesce(sum(${archiveRuns.bytesFreed}), 0)::bigint`,
        first: sql<string | null>`min(${archiveRuns.startedAt})`,
      })
      .from(archiveRuns)
      .where(eq(archiveRuns.mode, "live"));
    const rows = await selectArchiveUsage(db, { workspaceIds: stored.workspaceIds });
    const kept = classify(rows, policyOf(stored)).kept;

    const kinds = new Map<string, { files: number; bytes: number }>();
    const spaces = new Map<string, { bytes: number; keptBytes: number; archivedBytes: number }>();
    const space = (id: string) => {
      const entry = spaces.get(id) ?? { bytes: 0, keptBytes: 0, archivedBytes: 0 };
      spaces.set(id, entry);
      return entry;
    };
    let files = 0;
    let bytes = 0;
    for (const row of onServer.rows) {
      const kind = ["media", "render", "studio"].includes(row.kind) ? row.kind : "other";
      const entry = kinds.get(kind) ?? { files: 0, bytes: 0 };
      entry.files += row.files;
      entry.bytes += Number(row.bytes);
      kinds.set(kind, entry);
      space(row.workspace_id).bytes += Number(row.bytes);
      files += row.files;
      bytes += Number(row.bytes);
    }
    let archivedFiles = 0;
    let archivedBytes = 0;
    for (const row of inDrive.rows) {
      space(row.workspace_id).archivedBytes += Number(row.bytes);
      archivedFiles += row.files;
      archivedBytes += Number(row.bytes);
    }
    for (const row of kept) {
      space(row.workspaceId).keptBytes += row.bytes;
    }
    const first = runs[0]?.first ?? null;
    return {
      totals: { files, bytes },
      byKind: ["media", "render", "studio", "other"].map((kind) => ({
        kind,
        ...(kinds.get(kind) ?? { files: 0, bytes: 0 }),
      })),
      byWorkspace: [...spaces].map(([workspaceId, totals]) => ({ workspaceId, ...totals })),
      archived: { files: archivedFiles, bytes: archivedBytes },
      freedBytes: Number(runs[0]?.freed ?? 0),
      firstRunAt: first === null ? null : new Date(first).toISOString(),
    };
  }

  async function runsPage(query: {
    page?: number;
    pageSize?: number;
  }): Promise<OffsetPage<ArchiveRun>> {
    await recoverOrphans();
    const pageSize = query.pageSize ?? 10;
    const [counted] = await db.select({ n: count() }).from(archiveRuns);
    const total = counted?.n ?? 0;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(query.page ?? 1, pageCount);
    const rows = await db
      .select()
      .from(archiveRuns)
      .orderBy(desc(archiveRuns.startedAt), desc(archiveRuns.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    return { items: rows.map(toArchiveRun), total, page, pageSize, pageCount };
  }

  // ---------------------------------------------------------------- kept delete

  async function deleteKept(
    assetIds: readonly string[],
    userId: string,
  ): Promise<KeptDeleteResponse> {
    const stored = await loadSettings();
    const policy = { ...policyOf(stored), workspaceIds: null };
    const rows = await selectArchiveUsage(db, { assetIds: [...assetIds] });
    const wanted = new Set(assetIds);
    const deleted: string[] = [];
    const failed: KeptDeleteResponse["failed"] = [];
    let bytesFreed = 0;
    const byKey = new Map<string, ArchiveUsageRow[]>();
    for (const row of rows) {
      const list = byKey.get(row.storageKey) ?? [];
      list.push(row);
      byKey.set(row.storageKey, list);
    }
    const seen = new Set<string>();
    for (const [storageKey, members] of byKey) {
      const chosen = members.filter((member) => wanted.has(member.id));
      for (const member of chosen) seen.add(member.id);
      if (chosen.length === 0) continue;
      const refuse = (code: string, message: string) => {
        for (const member of chosen) failed.push({ assetId: member.id, code, message });
      };
      if (!chosen.every((member) => isKeptAsset(member, policy))) {
        refuse("not_kept", "This file is not kept on the server any more.");
        continue;
      }
      const ready = members.filter((member) => member.status === "ready");
      if (!ready.every((member) => wanted.has(member.id))) {
        refuse("shared_object", "Another item still uses this file.");
        continue;
      }
      const now = clock.now();
      const updated = await transaction(db, async (tx) => {
        const rowsChanged = await tx
          .update(assets)
          .set({
            status: "discarded",
            meta: sql`${assets.meta} || ${JSON.stringify({ discardedAt: now.toISOString() })}::jsonb`,
          })
          .where(
            and(
              inArray(
                assets.id,
                ready.map((member) => member.id),
              ),
              eq(assets.status, "ready"),
            ),
          )
          .returning();
        if (rowsChanged.length !== ready.length) {
          throw new ArchiveStepError("changed", "The file changed; try again.");
        }
        await audit(tx, {
          actorKind: "user",
          actorId: userId,
          action: "archive.kept.deleted",
          targetType: "asset",
          targetId: chosen[0]?.id ?? null,
          data: { assets: rowsChanged.length, bytes: ready[0]?.bytes ?? 0 },
        });
        publishAssets(tx, rowsChanged);
        return rowsChanged;
      }).catch((error: unknown) => {
        if (error instanceof ArchiveStepError) return null;
        throw error;
      });
      if (updated === null) {
        refuse("changed", "The file changed; try again.");
        continue;
      }
      try {
        await storage.delete(storageKey);
        bytesFreed += ready[0]?.bytes ?? 0;
      } catch (error) {
        log.error({ err: error, storageKey }, "kept media discarded, but its object stayed");
      }
      for (const member of chosen) deleted.push(member.id);
    }
    for (const assetId of assetIds) {
      if (!seen.has(assetId)) {
        failed.push({
          assetId,
          code: "not_found",
          message: "No file kept on the server has that id.",
        });
      }
    }
    return { deleted, failed, bytesFreed };
  }

  // ---------------------------------------------------------------- restore and discard

  async function groupArchives(storageKey: string) {
    return db
      .select({ asset: assets, archive: assetArchives })
      .from(assets)
      .innerJoin(assetArchives, eq(assetArchives.assetId, assets.id))
      .where(and(eq(assets.storageKey, storageKey), eq(assets.status, "archived")));
  }

  async function detailOf(row: AssetRow, owner: boolean): Promise<AssetDetail> {
    const archives = await archivesOf(db, [row.id], { origin: environment.origin, owner });
    return toAssetDetail(row, archives.get(row.id) ?? null);
  }

  async function requestRestore(assetId: string, userId: string, owner: boolean) {
    const [row] = await db
      .select({ asset: assets, archive: assetArchives })
      .from(assets)
      .leftJoin(assetArchives, eq(assetArchives.assetId, assets.id))
      .where(eq(assets.id, assetId));
    if (row === undefined) throw notFound("No asset has that id.");
    if (row.asset.status !== "archived" || row.archive === null) {
      throw new HttpError(409, "not_archived", "This file is not in Google Drive.");
    }
    if (row.archive.restoreStatus === "queued" || row.archive.restoreStatus === "running") {
      throw new HttpError(409, "restore_in_progress", "This file is already being restored.");
    }
    if (row.archive.driveDeletedAt !== null) {
      throw new HttpError(409, "drive_file_missing", "The file is no longer in Google Drive.");
    }
    if ((await connections.unavailableReason(row.archive.origin)) !== null) {
      throw archiveUnavailable();
    }
    const group = await groupArchives(row.asset.storageKey);
    await transaction(db, async (tx) => {
      await tx
        .update(assetArchives)
        .set({ restoreStatus: "queued", restoreBytesDone: null, restoreError: null })
        .where(
          inArray(
            assetArchives.assetId,
            group.map((member) => member.asset.id),
          ),
        );
      await deps.scheduler.enqueue(
        tx,
        "archive.restore",
        { assetId },
        { dedupeKey: `archive.restore:${assetId}` },
      );
      await audit(tx, {
        actorKind: "user",
        actorId: userId,
        action: "asset.restore_requested",
        targetType: "asset",
        targetId: assetId,
      });
      publishAssets(
        tx,
        group.map((member) => member.asset),
      );
    });
    return detailOf(row.asset, owner);
  }

  async function failRestore(storageKey: string, error: ArchiveError): Promise<void> {
    const group = await groupArchives(storageKey);
    if (group.length === 0) return;
    await transaction(db, async (tx) => {
      await tx
        .update(assetArchives)
        .set({ restoreStatus: "failed", restoreError: error, restoreBytesDone: null })
        .where(
          inArray(
            assetArchives.assetId,
            group.map((member) => member.asset.id),
          ),
        );
      publishAssets(
        tx,
        group.map((member) => member.asset),
      );
    });
  }

  /** Puts the archived object back on the server. Returns the error code, or null when done. */
  async function executeRestore(
    assetId: string,
    signal?: AbortSignal,
  ): Promise<ArchiveError | null> {
    const [row] = await db
      .select({ asset: assets, archive: assetArchives })
      .from(assets)
      .innerJoin(assetArchives, eq(assetArchives.assetId, assets.id))
      .where(eq(assets.id, assetId));
    if (row === undefined || row.asset.status !== "archived") {
      if (row !== undefined) {
        await db
          .update(assetArchives)
          .set({ restoreStatus: null, restoreBytesDone: null })
          .where(eq(assetArchives.assetId, assetId));
      }
      return null;
    }
    const { asset, archive } = row;
    const fail = async (code: string, message: string): Promise<ArchiveError> => {
      const error = { code, message };
      await failRestore(asset.storageKey, error);
      return error;
    };
    const connection = archive.origin === environment.origin ? await connections.usable() : null;
    if (connection === null) {
      return fail("archive_unavailable", "Google Drive isn't connected on this environment.");
    }
    const group = await groupArchives(asset.storageKey);
    const groupIds = group.map((member) => member.asset.id);
    await db
      .update(assetArchives)
      .set({ restoreStatus: "running", restoreBytesDone: 0 })
      .where(inArray(assetArchives.assetId, groupIds));
    publishAssets(
      db,
      group.map((member) => member.asset),
    );

    try {
      const file = await connection.withToken((token) =>
        client.getFile(token, archive.driveFileId),
      );
      if (file === null || file.trashed) {
        return fail("drive_file_missing", "The file is no longer in Google Drive.");
      }
      const response = await connection.withToken((token) =>
        client.download(token, archive.driveFileId, signal === undefined ? {} : { signal }),
      );
      if (response.body === null) {
        return fail("drive_unavailable", "Google Drive sent no file.");
      }
      const hash = createHash("sha256");
      let bytes = 0;
      let lastWrite = Date.now();
      const progress = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          hash.update(chunk);
          bytes += chunk.length;
          if (Date.now() - lastWrite >= RESTORE_PROGRESS_MS) {
            lastWrite = Date.now();
            void db
              .update(assetArchives)
              .set({ restoreBytesDone: bytes })
              .where(inArray(assetArchives.assetId, groupIds))
              .then(() => publishAssets(db, [asset]))
              .catch(() => undefined);
          }
          callback(null, chunk);
        },
      });
      const source = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
      source.pipe(progress);
      source.on("error", (error) => progress.destroy(error));
      const upload = await storage.presignPut({
        key: asset.storageKey,
        mime: asset.mime,
        bytes: asset.bytes,
        sha256: asset.sha256,
      });
      const put = await doFetch(upload.url, {
        method: "PUT",
        headers: upload.headers,
        body: Readable.toWeb(progress) as unknown as RequestInit["body"],
        duplex: "half",
        ...(signal === undefined ? {} : { signal }),
      } as RequestInit);
      await put.body?.cancel();
      const sha256 = hash.digest("hex");
      if (!put.ok || sha256 !== asset.sha256 || bytes !== asset.bytes) {
        if (put.ok) {
          await storage.delete(asset.storageKey).catch(() => undefined);
        }
        return fail(
          "sha256_mismatch",
          "The file from Drive didn't match the original, so it was not restored.",
        );
      }
      const stored = await storage.head(asset.storageKey);
      if (stored === null || stored.bytes !== asset.bytes) {
        return fail("sha256_mismatch", "The restored file was not stored whole.");
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof DriveApiError) {
        return fail(
          error.code === "not_found" ? "drive_file_missing" : "drive_unavailable",
          error.code === "not_found"
            ? "The file is no longer in Google Drive."
            : "Google Drive didn't respond. Try again in a minute.",
        );
      }
      log.error({ err: error, assetId }, "restore failed");
      return fail("restore_failed", "The restore failed. Try again.");
    }

    const now = clock.now();
    await transaction(db, async (tx) => {
      const restored = await tx
        .update(assets)
        .set({ status: "ready" })
        .where(and(eq(assets.storageKey, asset.storageKey), eq(assets.status, "archived")))
        .returning();
      await tx
        .update(assetArchives)
        .set({ restoredAt: now, restoreStatus: null, restoreBytesDone: null, restoreError: null })
        .where(
          inArray(
            assetArchives.assetId,
            restored.map((member) => member.id),
          ),
        );
      publishAssets(tx, restored);
    });
    log.info({ assetId, bytes: asset.bytes }, "restored from Drive");
    return null;
  }

  async function discard(
    assetIds: readonly string[],
    input: { deleteFromDrive: boolean },
    userId: string,
  ): Promise<AssetRow[]> {
    const rows = await db
      .select({ asset: assets, archive: assetArchives })
      .from(assets)
      .innerJoin(assetArchives, eq(assetArchives.assetId, assets.id))
      .where(and(inArray(assets.id, [...assetIds]), eq(assets.status, "archived")));
    if (rows.length === 0) {
      throw new HttpError(409, "not_archived", "No archived file to discard.");
    }
    let connection: UsableConnection | null = null;
    const now = clock.now();
    const fileIds = [...new Set(rows.map((row) => row.archive.driveFileId))];
    if (input.deleteFromDrive) {
      const foreign = rows.some((row) => row.archive.origin !== environment.origin);
      connection = foreign ? null : await connections.usable();
      if (connection === null) {
        throw archiveUnavailable();
      }
      // Check every file first, so nothing is deleted when one is outside the folder.
      for (const fileId of fileIds) {
        const usable = connection;
        const inside = await usable.withToken((token) =>
          client.isInsideFolder(token, fileId, usable.row.rootFolderId),
        );
        if (!inside) {
          throw new HttpError(
            409,
            "outside_root",
            "A file is outside this environment's Drive folder, so Loomcast won't delete it.",
          );
        }
      }
    }
    // A Drive file deleted for good takes every asset archived to it along.
    const affected = input.deleteFromDrive
      ? await db
          .select({ asset: assets, archive: assetArchives })
          .from(assets)
          .innerJoin(assetArchives, eq(assetArchives.assetId, assets.id))
          .where(and(inArray(assetArchives.driveFileId, fileIds), eq(assets.status, "archived")))
      : rows;
    if (connection !== null) {
      for (const fileId of fileIds) {
        const usable = connection;
        await usable.withToken((token) => client.deleteFile(token, fileId));
      }
    }
    const ids = affected.map((row) => row.asset.id);
    return transaction(db, async (tx) => {
      const changed = await tx
        .update(assets)
        .set({ status: "discarded" })
        .where(and(inArray(assets.id, ids), eq(assets.status, "archived")))
        .returning();
      await tx
        .update(assetArchives)
        .set({
          discardedAt: now,
          restoreStatus: null,
          restoreError: null,
          ...(input.deleteFromDrive ? { driveDeletedAt: now } : {}),
        })
        .where(inArray(assetArchives.assetId, ids));
      await audit(tx, {
        actorKind: "user",
        actorId: userId,
        action: "asset.discarded",
        targetType: "asset",
        targetId: ids[0] ?? null,
        data: { assets: ids.length, deleteFromDrive: input.deleteFromDrive },
      });
      publishAssets(tx, changed);
      return changed;
    });
  }

  // ---------------------------------------------------------------- settings writes

  async function updateSettings(
    input: UpdateArchiveSettingsRequest,
    userId: string,
  ): Promise<ArchiveSettings> {
    const before = await loadSettings();
    if (input.enabled && !before.enabled && (await connections.usable()) === null) {
      throw validationFailed([
        { path: "enabled", message: "Connect Google Drive on this environment first." },
      ]);
    }
    if (input.workspaceIds !== null) {
      const found = await db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(inArray(workspaces.id, input.workspaceIds));
      if (found.length !== input.workspaceIds.length) {
        throw validationFailed([
          { path: "workspaceIds", message: "No workspace has one of these ids" },
        ]);
      }
    }
    const values = { ...input, updatedBy: userId };
    await transaction(db, async (tx) => {
      await tx
        .insert(archiveSettings)
        .values({ id: 1, ...values })
        .onConflictDoUpdate({ target: archiveSettings.id, set: values });
      await audit(tx, {
        actorKind: "user",
        actorId: userId,
        action: "archive.settings.updated",
        targetType: "archive_settings",
        data: { enabled: input.enabled, afterDays: input.afterDays },
      });
    });
    return settingsView(await loadSettings());
  }

  /** Archived files and bytes made on this environment, not discarded. */
  async function archivedHere(): Promise<{ files: number; bytes: number }> {
    const [row] = await db
      .select({
        files: sql<number>`count(distinct ${assetArchives.driveFileId})::int`,
        bytes: sql<string>`coalesce(sum(${assetArchives.bytes}), 0)::bigint`,
      })
      .from(assetArchives)
      .innerJoin(assets, eq(assets.id, assetArchives.assetId))
      .where(and(eq(assetArchives.origin, environment.origin), eq(assets.status, "archived")));
    return { files: row?.files ?? 0, bytes: Number(row?.bytes ?? 0) };
  }

  return {
    loadSettings,
    async settings() {
      return settingsView(await loadSettings());
    },
    updateSettings,
    preview,
    keptPage,
    storageTotals,
    runsPage,
    startRun,
    executeRun,
    sweep,
    deleteKept,
    requestRestore,
    executeRestore,
    discard,
    detailOf,
    archivedHere,
    deleteDriveFile,
  };
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset })).toString("base64url");
}

function decodeCursor(cursor: string): number {
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { o?: unknown };
    return typeof value.o === "number" && Number.isInteger(value.o) && value.o >= 0 ? value.o : 0;
  } catch {
    return 0;
  }
}
