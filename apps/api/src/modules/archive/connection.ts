import {
  type ArchiveUnavailableReason,
  DRIVE_BACKUPS_FOLDER,
  type DriveLastError,
  slugify,
} from "@loomcast/contracts";
import {
  type Database,
  type DriveConnectionRow,
  driveConnections,
  driveFolders,
} from "@loomcast/db";
import { and, eq, ne } from "drizzle-orm";
import type { DriveConfig } from "../../env";
import type { Clock } from "../../lib/clock";
import type { Logger } from "../../lib/logger";
import { driveConnectionAad, sealedSecretOf, type TokenVault } from "../../lib/vault";
import { DriveApiError, type DriveClient } from "./drive-client";

// This environment's Google Drive connection. A server only ever reads the row of its own origin
// (`APP_ORIGIN`): a database restored from production keeps production's row, which is listed as
// "another environment" and whose token is never opened here.

/** Where this environment archives to. */
export interface DriveEnvironment {
  /** The server's `APP_ORIGIN`: the connection row it may use. */
  origin: string;
  /** `loomcast` in production, `loomcast-<host>` anywhere else. */
  rootName: string;
  /** `VPS Backups/<rootName>/`. */
  rootPath: string;
}

/**
 * The environment of a server. Production (served over HTTPS with `NODE_ENV=production`) writes
 * to `VPS Backups/loomcast/`; any other origin to `VPS Backups/loomcast-<host>/`, so a local copy
 * of production never shares production's folder.
 */
export function driveEnvironment(config: {
  appOrigin: string;
  isProduction: boolean;
}): DriveEnvironment {
  const url = new URL(config.appOrigin);
  const production = config.isProduction && url.protocol === "https:";
  const rootName = production ? "loomcast" : `loomcast-${slugify(url.hostname, 40) || "local"}`;
  return {
    origin: url.origin,
    rootName,
    rootPath: `${DRIVE_BACKUPS_FOLDER}/${rootName}/`,
  };
}

/** Lifetime kept off an access token's expiry, so a token never runs out mid-request. */
const TOKEN_MARGIN_MS = 2 * 60_000;

/** `lastOkAt` is written at most this often. */
const OK_WRITE_INTERVAL_MS = 60_000;

/** Errors that mean the stored access is gone: the owner must reconnect. */
export const REAUTH_CODES: ReadonlySet<string> = new Set(["invalid_grant", "token_revoked"]);

export interface UsableConnection {
  row: DriveConnectionRow;
  /** Runs `call` with an access token, refreshing it once if Google refuses it. */
  withToken<T>(call: (token: string) => Promise<T>): Promise<T>;
}

export interface DriveConnections {
  readonly environment: DriveEnvironment;
  /** Whether the server has a Google client and a vault to seal tokens. */
  configured(): boolean;
  /** This environment's row, in any status, or null. */
  current(): Promise<DriveConnectionRow | null>;
  /** Rows made on other origins; never used here. */
  others(): Promise<DriveConnectionRow[]>;
  /**
   * This environment's connection, when it holds a token (`active`, or `error` after a failure
   * that may clear). Null otherwise. Never returns another origin's row.
   */
  usable(): Promise<UsableConnection | null>;
  /** Why archived files of `origin` cannot be reached here, or null when they can. */
  unavailableReason(origin: string): Promise<ArchiveUnavailableReason | null>;
  /** The refresh token sealed in `row`. Throws when it holds none. */
  refreshToken(row: DriveConnectionRow): string;
  /** Records a failure: `status: error` and `lastError`. */
  markError(row: DriveConnectionRow, error: { code: string; message: string }): Promise<void>;
  /** Records a success: `status: active`, `lastOkAt`, and clears `lastError`. */
  markOk(row: DriveConnectionRow): Promise<void>;
  /** Forgets cached access tokens and folder ids of `connectionId`. */
  forget(connectionId: string): void;
  /** The folder id of `path` under the connection's root, creating the folders on the way. */
  ensureFolder(connection: UsableConnection, path: readonly string[]): Promise<string>;
}

export interface DriveConnectionsDeps {
  db: Database;
  vault: TokenVault;
  clock: Clock;
  logger: Logger;
  config: { appOrigin: string; isProduction: boolean; drive?: DriveConfig | null };
  client: DriveClient;
}

export function createDriveConnections(deps: DriveConnectionsDeps): DriveConnections {
  const { db, vault, clock, client } = deps;
  const environment = driveEnvironment(deps.config);
  const tokens = new Map<string, { token: string; expiresAt: number }>();
  const lastOkWrite = new Map<string, number>();

  async function current(): Promise<DriveConnectionRow | null> {
    const [row] = await db
      .select()
      .from(driveConnections)
      .where(eq(driveConnections.origin, environment.origin))
      .limit(1);
    return row ?? null;
  }

  function refreshToken(row: DriveConnectionRow): string {
    // Belt and braces: the query already matched the origin, but a token is only ever opened
    // for this environment's own row.
    if (row.origin !== environment.origin) {
      throw new Error("Refusing to use a Drive connection of another environment");
    }
    const sealed = sealedSecretOf(row);
    if (sealed === null) {
      throw new DriveApiError("invalid_grant", "The connection holds no access.");
    }
    const value = vault.decrypt(sealed, driveConnectionAad(row.id));
    if (typeof value.refreshToken !== "string" || value.refreshToken === "") {
      throw new DriveApiError("invalid_grant", "The connection holds no access.");
    }
    return value.refreshToken;
  }

  async function accessToken(row: DriveConnectionRow, force: boolean): Promise<string> {
    const cached = tokens.get(row.id);
    const now = clock.now().getTime();
    if (!force && cached !== undefined && cached.expiresAt > now) {
      return cached.token;
    }
    const drive = deps.config.drive;
    if (drive === undefined || drive === null) {
      throw new DriveApiError("invalid_grant", "Google Drive is not configured on this server.");
    }
    try {
      const set = await client.refreshAccessToken({
        clientId: drive.clientId,
        clientSecret: drive.clientSecret,
        refreshToken: refreshToken(row),
      });
      tokens.set(row.id, {
        token: set.accessToken,
        expiresAt: now + set.expiresInSeconds * 1000 - TOKEN_MARGIN_MS,
      });
      return set.accessToken;
    } catch (error) {
      if (error instanceof DriveApiError) {
        await markError(row, {
          code: error.code === "invalid_grant" ? "invalid_grant" : "drive_unavailable",
          message:
            error.code === "invalid_grant"
              ? "Google refused the stored access. Reconnect Google Drive."
              : error.message,
        });
      }
      throw error;
    }
  }

  async function markError(row: DriveConnectionRow, error: { code: string; message: string }) {
    const lastError: DriveLastError = {
      code: error.code.slice(0, 64),
      message: error.message.slice(0, 500),
      at: clock.now().toISOString(),
    };
    await db
      .update(driveConnections)
      .set({ status: "error", lastError })
      .where(and(eq(driveConnections.id, row.id), ne(driveConnections.status, "disconnected")));
  }

  async function markOk(row: DriveConnectionRow) {
    const now = clock.now();
    const last = lastOkWrite.get(row.id) ?? 0;
    if (row.status === "active" && now.getTime() - last < OK_WRITE_INTERVAL_MS) {
      return;
    }
    lastOkWrite.set(row.id, now.getTime());
    await db
      .update(driveConnections)
      .set({ status: "active", lastOkAt: now, lastError: null })
      .where(and(eq(driveConnections.id, row.id), ne(driveConnections.status, "disconnected")));
  }

  function usableOf(row: DriveConnectionRow): UsableConnection {
    return {
      row,
      async withToken(call) {
        let result: Awaited<ReturnType<typeof call>>;
        try {
          result = await call(await accessToken(row, false));
        } catch (error) {
          if (!(error instanceof DriveApiError) || error.code !== "unauthorized") {
            throw error;
          }
          result = await call(await accessToken(row, true));
        }
        await markOk(row).catch((error: unknown) => {
          deps.logger.warn({ err: error }, "could not record a working Drive connection");
        });
        return result;
      },
    };
  }

  const folderCache = new Map<string, string>();

  return {
    environment,
    configured: () =>
      deps.config.drive !== undefined && deps.config.drive !== null && vault.configured,
    current,
    async others() {
      return db
        .select()
        .from(driveConnections)
        .where(ne(driveConnections.origin, environment.origin));
    },
    async usable() {
      const row = await current();
      if (row === null || row.status === "disconnected" || row.secretCiphertext === null) {
        return null;
      }
      return usableOf(row);
    },
    async unavailableReason(origin) {
      if (origin !== environment.origin) {
        return "other_environment";
      }
      const row = await current();
      if (row === null || row.status === "disconnected") {
        return "not_connected";
      }
      return row.status === "error" ? "connection_error" : null;
    },
    refreshToken,
    markError,
    markOk,
    forget(connectionId) {
      tokens.delete(connectionId);
      lastOkWrite.delete(connectionId);
      for (const key of [...folderCache.keys()]) {
        if (key.startsWith(`${connectionId}:`)) {
          folderCache.delete(key);
        }
      }
    },
    async ensureFolder(connection, path) {
      const { row } = connection;
      let parent = row.rootFolderId;
      for (let depth = 1; depth <= path.length; depth += 1) {
        const relative = path.slice(0, depth).join("/");
        const cacheKey = `${row.id}:${relative}`;
        const cached = folderCache.get(cacheKey);
        if (cached !== undefined) {
          parent = cached;
          continue;
        }
        const [stored] = await db
          .select({ folderId: driveFolders.folderId })
          .from(driveFolders)
          .where(and(eq(driveFolders.connectionId, row.id), eq(driveFolders.path, relative)))
          .limit(1);
        let folderId = stored?.folderId ?? null;
        if (folderId === null) {
          const name = path[depth - 1] ?? "";
          const within = parent;
          folderId = await connection.withToken(
            async (token) =>
              (await client.findFolder(token, name, within)) ??
              (await client.createFolder(token, name, within)),
          );
          await db
            .insert(driveFolders)
            .values({ connectionId: row.id, path: relative, folderId })
            .onConflictDoNothing();
        }
        folderCache.set(cacheKey, folderId);
        parent = folderId;
      }
      return parent;
    },
  };
}

/** Whether a connection error means the owner must reconnect. */
export function needsReconnect(error: DriveLastError | null): boolean {
  return error !== null && REAUTH_CODES.has(error.code);
}
