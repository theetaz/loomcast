import { createHash, randomUUID } from "node:crypto";
import {
  ArchiveRunsQuerySchema,
  DiscardAssetRequestSchema,
  DiscardItemMediaRequestSchema,
  DRIVE_FILE_SCOPE,
  DriveCallbackQuerySchema,
  type DriveConnectError,
  type DriveStatus,
  KeptAssetsRequestSchema,
  KeptQuerySchema,
  routes,
  STORAGE_SETTINGS_PATH,
  StartArchiveRunRequestSchema,
  UpdateArchiveSettingsRequestSchema,
  UpdateDriveBackupsRequestSchema,
} from "@loomcast/contracts";
import {
  assetArchives,
  assets,
  consumeDriveOAuthState,
  driveConnections,
  driveFolders,
  driveOAuthStates,
  purgeExpiredDriveOAuthStates,
} from "@loomcast/db";
import { and, eq, isNull } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { ModuleDeps } from "../../deps";
import { audit } from "../../lib/audit";
import { transaction } from "../../lib/db";
import { forbidden, HttpError, notFound, validationFailed } from "../../lib/errors";
import { clientIp, idParam, issueDetails, readJson } from "../../lib/http";
import { contentDisposition } from "../../lib/storage";
import { driveConnectionAad, driveOAuthStateAad, sealedSecretOf } from "../../lib/vault";
import type { AppEnv } from "../../types";
import { currentUser } from "../auth/guards";
import { createDriveBackups } from "./backups";
import { createDriveConnections, type DriveConnections } from "./connection";
import { archivesOf } from "./detail";
import { createDriveClient, DriveApiError, type DriveClient } from "./drive-client";
import { archiveUnavailable, createArchiveService, toArchiveRun } from "./service";
import { ffmpegThumbnailMaker } from "./thumbnail";

export { driveEnvironment } from "./connection";
export { createDriveClient, DriveApiError } from "./drive-client";
export { chosenGroups, classify } from "./eligibility";
export { nextArchiveRunAt } from "./service";
export { ffmpegThumbnailMaker, type ThumbnailMaker, thumbnailSeekSeconds } from "./thumbnail";

/** How long a Drive sign-in may take. */
export const DRIVE_STATE_TTL_MS = 10 * 60_000;

const STATE_BYTES = 32;
const PKCE_VERIFIER_BYTES = 48;

function parseQuery<S extends z.ZodType>(c: Context<AppEnv>, schema: S): z.output<S> {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) {
    throw validationFailed(issueDetails(parsed.error));
  }
  return parsed.data;
}

function requireOwner(c: Context<AppEnv>, what: string) {
  const user = currentUser(c);
  if (user.role !== "owner") {
    throw forbidden(`Only the owner can ${what}.`);
  }
  return user;
}

function noStoreRedirect(c: Context<AppEnv>, location: string): Response {
  c.header("Cache-Control", "no-store");
  return c.redirect(location, 302);
}

function returnLocation(outcome: { connected: true } | { error: DriveConnectError }): string {
  const search = new URLSearchParams(
    "connected" in outcome ? { drive: "connected" } : { drive_error: outcome.error },
  );
  return `${STORAGE_SETTINGS_PATH}?${search.toString()}`;
}

/** A Range header of one plain span (`bytes=0-99`, `bytes=100-`), or null. */
function simpleRange(header: string | undefined): string | null {
  if (header === undefined) return null;
  return /^bytes=\d+-\d*$/.test(header.trim()) ? header.trim() : null;
}

/**
 * The Google Drive archive (`drive.*`, `archive.*`, `assets.download`, `assets.restore`,
 * `assets.discard`, `content.discardMedia`) and its scheduled tasks: `archive.run` (hourly check
 * and each run), `archive.restore`, and `archive.backups` (copies of the encrypted database
 * backups, hourly and after "Copy now").
 *
 * Everything is owner-only except downloading an archived file (any member) and restoring one
 * (owners and admins). Tokens are sealed in `drive_connections`, opened only for this
 * environment's own row, and never logged, audited or returned.
 */
export function register(app: Hono<AppEnv>, deps: ModuleDeps): Hono<AppEnv> {
  const { db, vault, clock, config } = deps;
  const logger = deps.logger.child({ module: "archive" });
  const options = deps.archive ?? {};
  const client: DriveClient = createDriveClient({
    ...(options.retryDelayMs === undefined ? {} : { retryDelayMs: options.retryDelayMs }),
  });
  const connections: DriveConnections = createDriveConnections({
    db,
    vault,
    clock,
    logger,
    config,
    client,
  });
  const service = createArchiveService({
    db,
    bus: deps.bus,
    clock,
    logger,
    storage: deps.storage,
    assets: deps.assets,
    scheduler: deps.scheduler,
    connections,
    client,
    thumbnails: options.thumbnails ?? ffmpegThumbnailMaker(),
    ...(options.chunkBytes === undefined ? {} : { chunkBytes: options.chunkBytes }),
  });
  const backups = createDriveBackups({
    db,
    clock,
    logger,
    connections,
    client,
    backupDir: config.backupDir,
    deleteDriveFile: service.deleteDriveFile,
    ...(options.chunkBytes === undefined ? {} : { chunkBytes: options.chunkBytes }),
  });
  const environment = connections.environment;
  const router = new Hono<AppEnv>();

  // ---------------------------------------------------------------- Google Drive

  async function driveStatus(): Promise<DriveStatus> {
    const [row, others, archived] = await Promise.all([
      connections.current(),
      connections.others(),
      service.archivedHere(),
    ]);
    let quota: DriveStatus["quota"] = null;
    const usable =
      row !== null && row.status !== "disconnected" ? await connections.usable() : null;
    if (usable !== null) {
      try {
        quota = await usable.withToken((token) => client.quota(token));
      } catch (error) {
        logger.warn(
          { code: error instanceof DriveApiError ? error.code : "error" },
          "Drive quota not read",
        );
      }
    }
    const fresh = row === null ? null : await connections.current();
    return {
      configured: connections.configured(),
      origin: environment.origin,
      plannedRootPath: environment.rootPath,
      connection:
        fresh === null
          ? null
          : {
              status: fresh.status,
              accountEmail: fresh.accountEmail,
              accountName: fresh.accountName,
              rootFolderId: fresh.rootFolderId,
              rootFolderPath: fresh.rootFolderPath,
              connectedAt: fresh.connectedAt.toISOString(),
              lastOkAt: fresh.lastOkAt?.toISOString() ?? null,
              lastError: fresh.lastError,
            },
      otherEnvironments: others
        .filter((other) => other.status !== "disconnected")
        .map((other) => ({ origin: other.origin, accountEmail: other.accountEmail })),
      quota,
      archived,
    };
  }

  router.get(routes["drive.status"].path, async (c) => {
    requireOwner(c, "see the Google Drive connection");
    c.header("Cache-Control", "no-store");
    return c.json(await driveStatus(), 200);
  });

  /** The origin the browser started from, when it is one this server may send Google back to. */
  function redirectOrigin(c: Context<AppEnv>): string {
    const drive = config.drive;
    const base = drive?.redirectBase ?? environment.origin;
    const allowed = drive?.allowedOrigins ?? [];
    for (const header of [c.req.header("origin"), c.req.header("referer")]) {
      if (header === undefined) continue;
      try {
        const origin = new URL(header).origin;
        if (allowed.includes(origin)) return origin;
      } catch {
        // Not a URL: ignore it.
      }
    }
    return base;
  }

  router.get(routes["drive.connectStart"].path, async (c) => {
    const user = requireOwner(c, "connect Google Drive");
    const drive = config.drive;
    if (drive === undefined || drive === null || !vault.configured) {
      return noStoreRedirect(c, returnLocation({ error: "not_configured" }));
    }
    const now = clock.now();
    await purgeExpiredDriveOAuthStates(db, { now });
    const origin = redirectOrigin(c);
    const redirectUri = `${origin}${routes["drive.connectCallback"].path}`;
    const id = randomUUID();
    const state = randomBytesUrl(STATE_BYTES);
    const verifier = randomBytesUrl(PKCE_VERIFIER_BYTES);
    const sealed = vault.encrypt({ codeVerifier: verifier }, driveOAuthStateAad(id));
    await db.insert(driveOAuthStates).values({
      id,
      stateHash: sha256Hex(state),
      userId: user.id,
      origin: environment.origin,
      redirectUri,
      pkceCiphertext: sealed.secretCiphertext,
      pkceNonce: sealed.secretNonce,
      keyVersion: sealed.keyVersion,
      expiresAt: new Date(now.getTime() + DRIVE_STATE_TTL_MS),
      createdAt: now,
    });
    const location = client.authorizeUrl({
      clientId: drive.clientId,
      redirectUri,
      state,
      codeChallenge: createHash("sha256").update(verifier, "ascii").digest("base64url"),
    });
    return noStoreRedirect(c, location);
  });

  router.get(routes["drive.connectCallback"].path, async (c) => {
    const user = requireOwner(c, "connect Google Drive");
    const fail = (error: DriveConnectError) => noStoreRedirect(c, returnLocation({ error }));
    const query = DriveCallbackQuerySchema.safeParse(c.req.query());
    if (!query.success) return fail("state_invalid");
    const { code, state, error, scope } = query.data;
    const now = clock.now();
    if (state === undefined || state === "") return fail("state_invalid");
    const consumed = await consumeDriveOAuthState(db, {
      stateHash: sha256Hex(state),
      userId: user.id,
      now,
    });
    if (error !== undefined) {
      logger.info({ reason: error.slice(0, 64) }, "Drive sign-in declined");
      return fail(error === "access_denied" ? "access_denied" : "exchange_failed");
    }
    if (!consumed.ok) {
      return fail(consumed.reason === "expired" ? "state_expired" : "state_invalid");
    }
    const drive = config.drive;
    if (drive === undefined || drive === null || !vault.configured) return fail("not_configured");
    if (consumed.row.origin !== environment.origin) return fail("state_invalid");
    if (code === undefined || code === "") return fail("exchange_failed");
    const sealedVerifier = sealedSecretOf({
      secretCiphertext: consumed.row.pkceCiphertext,
      secretNonce: consumed.row.pkceNonce,
      keyVersion: consumed.row.keyVersion,
    });
    const verifier =
      sealedVerifier === null
        ? null
        : vault.decrypt(sealedVerifier, driveOAuthStateAad(consumed.row.id)).codeVerifier;
    if (typeof verifier !== "string") return fail("state_invalid");
    if (scope !== undefined && !scope.split(/\s+/).includes(DRIVE_FILE_SCOPE)) {
      return fail("scope_missing");
    }

    let tokens: Awaited<ReturnType<DriveClient["exchangeCode"]>>;
    try {
      tokens = await client.exchangeCode({
        clientId: drive.clientId,
        clientSecret: drive.clientSecret,
        code,
        redirectUri: consumed.row.redirectUri,
        codeVerifier: verifier,
      });
    } catch (failure) {
      logger.warn(
        { code: failure instanceof DriveApiError ? failure.code : "error" },
        "Drive code exchange failed",
      );
      return fail("exchange_failed");
    }
    const revokeNew = () => client.revoke(tokens.refreshToken ?? tokens.accessToken);
    if (tokens.scopes.length > 0 && !tokens.scopes.includes(DRIVE_FILE_SCOPE)) {
      await revokeNew();
      return fail("scope_missing");
    }
    if (tokens.refreshToken === null) return fail("no_refresh_token");

    let account: Awaited<ReturnType<DriveClient["userinfo"]>>;
    try {
      account = await client.userinfo(tokens.accessToken);
    } catch {
      return fail("exchange_failed");
    }

    const existing = await connections.current();
    if (existing !== null && existing.accountId !== account.sub) {
      const [held] = await db
        .select({ id: assetArchives.assetId })
        .from(assetArchives)
        .where(
          and(eq(assetArchives.origin, environment.origin), isNull(assetArchives.driveDeletedAt)),
        )
        .limit(1);
      if (held !== undefined) {
        await revokeNew();
        return fail("account_mismatch");
      }
    }

    // This environment's folder: `VPS Backups/<root>/`, found or created.
    let rootFolderId: string;
    try {
      const accessToken = tokens.accessToken;
      const sameRoot =
        existing !== null && existing.accountId === account.sub
          ? await client.getFile(accessToken, existing.rootFolderId)
          : null;
      if (sameRoot !== null && !sameRoot.trashed) {
        rootFolderId = sameRoot.id;
      } else {
        const backups =
          (await client.findFolder(accessToken, "VPS Backups", "root")) ??
          (await client.createFolder(accessToken, "VPS Backups", "root"));
        rootFolderId =
          (await client.findFolder(accessToken, environment.rootName, backups)) ??
          (await client.createFolder(accessToken, environment.rootName, backups));
      }
    } catch (failure) {
      logger.warn(
        { code: failure instanceof DriveApiError ? failure.code : "error" },
        "Drive archive folder not created",
      );
      return fail("folder_failed");
    }

    const id = existing?.id ?? randomUUID();
    const sealed = vault.encrypt({ refreshToken: tokens.refreshToken }, driveConnectionAad(id));
    const values = {
      accountId: account.sub,
      accountEmail: account.email,
      accountName: account.name,
      rootFolderId,
      rootFolderPath: environment.rootPath,
      ...sealed,
      scopes: tokens.scopes,
      status: "active" as const,
      connectedByUser: user.id,
      connectedAt: now,
      lastOkAt: now,
      lastError: null,
    };
    await transaction(db, async (tx) => {
      if (existing === null) {
        await tx.insert(driveConnections).values({ id, origin: environment.origin, ...values });
      } else {
        await tx.update(driveConnections).set(values).where(eq(driveConnections.id, id));
        if (existing.rootFolderId !== rootFolderId || existing.accountId !== account.sub) {
          await tx.delete(driveFolders).where(eq(driveFolders.connectionId, id));
        }
      }
      await audit(tx, {
        actorKind: "user",
        actorId: user.id,
        action: "drive.connected",
        targetType: "drive_connection",
        targetId: id,
        data: { origin: environment.origin },
        ip: clientIp(c, config.trustProxy),
      });
    });
    connections.forget(id);
    if (
      existing !== null &&
      existing.secretCiphertext !== null &&
      existing.accountId === account.sub
    ) {
      // The previous token of the same account is replaced; let Google forget it too.
      try {
        const previous = connections.refreshToken(existing);
        if (previous !== tokens.refreshToken) await client.revoke(previous);
      } catch {
        // Best effort.
      }
    }
    return noStoreRedirect(c, returnLocation({ connected: true }));
  });

  router.post(routes["drive.disconnect"].path, async (c) => {
    const user = requireOwner(c, "disconnect Google Drive");
    const row = await connections.current();
    if (row !== null && row.status !== "disconnected") {
      try {
        await client.revoke(connections.refreshToken(row));
      } catch {
        // Best effort: the token is forgotten here either way.
      }
      await transaction(db, async (tx) => {
        await tx
          .update(driveConnections)
          .set({
            status: "disconnected",
            secretCiphertext: null,
            secretNonce: null,
            keyVersion: null,
            lastError: null,
          })
          .where(eq(driveConnections.id, row.id));
        await audit(tx, {
          actorKind: "user",
          actorId: user.id,
          action: "drive.disconnected",
          targetType: "drive_connection",
          targetId: row.id,
          ip: clientIp(c, config.trustProxy),
        });
      });
      connections.forget(row.id);
    }
    return c.json(await driveStatus(), 200);
  });

  // ---------------------------------------------------------------- policy, runs and reports

  router.get(routes["archive.settings"].path, async (c) => {
    requireOwner(c, "see the archive policy");
    return c.json(await service.settings(), 200);
  });

  router.put(routes["archive.updateSettings"].path, async (c) => {
    const user = requireOwner(c, "change the archive policy");
    const input = await readJson(c, UpdateArchiveSettingsRequestSchema);
    return c.json(await service.updateSettings(input, user.id), 200);
  });

  router.get(routes["archive.preview"].path, async (c) => {
    requireOwner(c, "see the archive preview");
    c.header("Cache-Control", "no-store");
    return c.json(await service.preview(), 200);
  });

  router.get(routes["archive.kept"].path, async (c) => {
    requireOwner(c, "see the media kept on the server");
    return c.json(await service.keptPage(parseQuery(c, KeptQuerySchema)), 200);
  });

  router.post(routes["archive.keptArchive"].path, async (c) => {
    const user = requireOwner(c, "archive kept media");
    const input = await readJson(c, KeptAssetsRequestSchema);
    const run = await service.startRun({
      mode: "live",
      trigger: "manual",
      assetIds: input.assetIds,
      userId: user.id,
    });
    return c.json(toArchiveRun(run), 201);
  });

  router.post(routes["archive.keptDelete"].path, async (c) => {
    const user = requireOwner(c, "delete kept media");
    const input = await readJson(c, KeptAssetsRequestSchema);
    return c.json(await service.deleteKept(input.assetIds, user.id), 200);
  });

  router.get(routes["archive.storage"].path, async (c) => {
    requireOwner(c, "see server storage");
    return c.json(await service.storageTotals(), 200);
  });

  router.get(routes["archive.runs"].path, async (c) => {
    requireOwner(c, "see archive runs");
    return c.json(await service.runsPage(parseQuery(c, ArchiveRunsQuerySchema)), 200);
  });

  router.post(routes["archive.startRun"].path, async (c) => {
    const user = requireOwner(c, "start an archive run");
    const input = await readJson(c, StartArchiveRunRequestSchema);
    const run = await service.startRun({ mode: input.mode, trigger: "manual", userId: user.id });
    return c.json(toArchiveRun(run), 201);
  });

  // ---------------------------------------------------------------- database backups

  router.get(routes["archive.backups"].path, async (c) => {
    requireOwner(c, "see the database backup copies");
    c.header("Cache-Control", "no-store");
    return c.json(await backups.status(), 200);
  });

  router.put(routes["archive.updateBackups"].path, async (c) => {
    const user = requireOwner(c, "change the database backup copies");
    const input = await readJson(c, UpdateDriveBackupsRequestSchema);
    return c.json(await backups.setEnabled(input.enabled, user.id), 200);
  });

  router.post(routes["archive.syncBackups"].path, async (c) => {
    requireOwner(c, "copy the database backups");
    const status = await backups.status();
    if (!status.enabled || status.state === "not_configured" || status.state === "disconnected") {
      throw new HttpError(
        409,
        "backups_unavailable",
        "Turn on copying database backups, with Google Drive connected, first.",
      );
    }
    await deps.scheduler.enqueue(
      "archive.backups",
      {},
      { dedupeKey: "archive.backups:now", onDuplicate: "keep" },
    );
    return c.json(status, 200);
  });

  // ---------------------------------------------------------------- archived assets

  router.get(routes["assets.download"].path, async (c) => {
    const user = currentUser(c);
    const id = idParam(c);
    const head = c.req.raw.method === "HEAD";
    const [row] = await db.select().from(assets).where(eq(assets.id, id)).limit(1);
    if (row === undefined) throw notFound("No asset has that id.");
    if (row.status === "ready") {
      const url = await deps.assets.url(id, { disposition: "attachment" });
      if (url === null) throw notFound("No asset has that id.");
      return noStoreRedirect(c, url.url);
    }
    if (row.status !== "archived") {
      throw new HttpError(409, "not_ready", "This file can't be downloaded.");
    }
    const archive = (await archivesOf(db, [id], { origin: environment.origin, owner: true })).get(
      id,
    );
    if (archive === undefined || !archive.available || archive.driveFileId === null) {
      throw archiveUnavailable();
    }
    const connection = await connections.usable();
    if (connection === null) throw archiveUnavailable();
    const fileId = archive.driveFileId;
    const headers: Record<string, string> = {
      "Cache-Control": "no-store",
      "Content-Type": row.mime,
      "Content-Disposition": contentDisposition("attachment", row.filename),
      "Accept-Ranges": "bytes",
    };
    try {
      if (head) {
        const file = await connection.withToken((token) => client.getFile(token, fileId));
        if (file === null || file.trashed) {
          throw new HttpError(410, "drive_file_missing", "The file is no longer in Google Drive.");
        }
        return new Response(null, {
          status: 200,
          headers: { ...headers, "Content-Length": String(file.size ?? row.bytes) },
        });
      }
      const range = simpleRange(c.req.header("range"));
      const response = await connection.withToken((token) =>
        client.download(token, fileId, {
          ...(range === null ? {} : { range }),
          signal: c.req.raw.signal,
        }),
      );
      const length = response.headers.get("content-length");
      const contentRange = response.headers.get("content-range");
      logger.info({ assetId: id, userId: user.id }, "archived file downloaded from Drive");
      return new Response(response.body, {
        status: response.status === 206 ? 206 : 200,
        headers: {
          ...headers,
          ...(length === null ? {} : { "Content-Length": length }),
          ...(contentRange === null ? {} : { "Content-Range": contentRange }),
        },
      });
    } catch (error) {
      if (error instanceof DriveApiError) {
        if (error.code === "not_found") {
          throw new HttpError(410, "drive_file_missing", "The file is no longer in Google Drive.");
        }
        throw new HttpError(502, "drive_unavailable", "Google Drive didn't respond. Try again.");
      }
      throw error;
    }
  });

  router.post(routes["assets.restore"].path, async (c) => {
    const user = currentUser(c);
    return c.json(await service.requestRestore(idParam(c), user.id, user.role === "owner"), 200);
  });

  async function discardResponse(
    c: Context<AppEnv>,
    ids: string[],
    deleteFromDrive: boolean,
    userId: string,
  ) {
    try {
      return await service.discard(ids, { deleteFromDrive }, userId);
    } catch (error) {
      if (error instanceof DriveApiError) {
        throw new HttpError(502, "drive_unavailable", "Google Drive didn't respond. Try again.");
      }
      throw error;
    } finally {
      c.header("Cache-Control", "no-store");
    }
  }

  router.post(routes["assets.discard"].path, async (c) => {
    const user = requireOwner(c, "discard archived media");
    const id = idParam(c);
    const input = await readJson(c, DiscardAssetRequestSchema);
    const [row] = await db.select({ id: assets.id }).from(assets).where(eq(assets.id, id));
    if (row === undefined) throw notFound("No asset has that id.");
    await discardResponse(c, [id], input.deleteFromDrive, user.id);
    const [after] = await db.select().from(assets).where(eq(assets.id, id));
    if (after === undefined) throw notFound("No asset has that id.");
    return c.json(await service.detailOf(after, true), 200);
  });

  router.post(routes["content.discardMedia"].path, async (c) => {
    const user = requireOwner(c, "discard archived media");
    const itemId = idParam(c);
    const input = await readJson(c, DiscardItemMediaRequestSchema);
    const archived = await db
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.itemId, itemId), eq(assets.status, "archived")));
    if (archived.length === 0) {
      throw new HttpError(409, "not_archived", "This item has no archived media.");
    }
    const changed = await discardResponse(
      c,
      archived.map((row) => row.id),
      input.deleteFromDrive,
      user.id,
    );
    const items = await Promise.all(changed.map((row) => service.detailOf(row, true)));
    return c.json({ items }, 200);
  });

  // ---------------------------------------------------------------- tasks

  deps.scheduler.register("archive.run", async ({ payload, signal, logger: log }) => {
    if (payload.runId === undefined) {
      await service.sweep();
      return;
    }
    await service.executeRun(payload.runId, signal);
    log.debug({ runId: payload.runId }, "archive run done");
  });

  deps.scheduler.register("archive.backups", async ({ signal, logger: log }) => {
    const outcome = await backups.sync(signal);
    if (outcome.uploaded > 0 || outcome.deleted > 0) {
      log.info({ uploaded: outcome.uploaded, deleted: outcome.deleted }, "backup copies synced");
    }
    const late = await backups.late();
    if (late !== null) {
      const status = await backups.status();
      await deps.alert({
        key: "backup.drive_late",
        title: "Database backups aren't reaching Google Drive",
        message: `${late.file} (taken ${late.at}) is not in Google Drive yet. ${
          status.lastError?.message ??
          (status.state === "disconnected"
            ? "Google Drive isn't connected on this environment."
            : "Check Settings > Storage & archive > Database backups.")
        }`,
        data: { file: late.file, state: status.state, code: status.lastError?.code ?? null },
      });
    }
  });

  deps.scheduler.register("archive.restore", async ({ payload, signal, logger: log }) => {
    const error = await service.executeRestore(payload.assetId, signal);
    if (error !== null) {
      log.warn({ assetId: payload.assetId, code: error.code }, "restore failed");
    }
  });

  app.route("/", router);
  return router;
}

function randomBytesUrl(size: number): string {
  return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size))).toString("base64url");
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
