import { createHash } from "node:crypto";
import type { Readable } from "node:stream";
import { DRIVE_OAUTH_SCOPES } from "@loomcast/contracts";

// A small Google OAuth and Drive v3 REST client over `fetch` (no googleapis dependency). Tokens are
// passed in by the caller and never appear in an error message or a log line. 429 and 5xx answers
// and network failures are retried with backoff; uploads are resumable and streamed in chunks, so
// a file is never held in memory whole.

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
export const DRIVE_API_URL = "https://www.googleapis.com/drive/v3";
export const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

export const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";

/** Resumable upload chunks must be a multiple of 256 KiB. */
export const DRIVE_CHUNK_UNIT = 256 * 1024;
export const DEFAULT_DRIVE_CHUNK_BYTES = 32 * DRIVE_CHUNK_UNIT;

export type DriveFetch = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Why a Google call failed:
 * - `invalid_grant`: the refresh token was revoked or expired; the owner must reconnect;
 * - `unauthorized`: the access token was refused (refresh and try again);
 * - `not_found`: no such file, or the app cannot see it;
 * - `drive_quota`: the Drive is full;
 * - `drive_unavailable`: Google kept failing or did not answer;
 * - `bad_request`: Google refused the request as malformed;
 * - `upload_failed`: a resumable upload could not finish.
 */
export type DriveErrorCode =
  | "invalid_grant"
  | "unauthorized"
  | "not_found"
  | "drive_quota"
  | "drive_unavailable"
  | "bad_request"
  | "upload_failed";

export class DriveApiError extends Error {
  constructor(
    readonly code: DriveErrorCode,
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "DriveApiError";
  }
}

export interface DriveClientOptions {
  fetch?: DriveFetch;
  /** First retry delay; doubles each attempt. Tests pass 1. */
  retryDelayMs?: number;
  /** Attempts per request, including the first. */
  maxAttempts?: number;
}

export interface TokenSet {
  accessToken: string;
  expiresInSeconds: number;
  refreshToken: string | null;
  scopes: string[];
}

export interface DriveUser {
  sub: string;
  email: string;
  name: string | null;
}

export interface DriveFile {
  id: string;
  name: string;
  md5Checksum: string | null;
  size: number | null;
  parents: string[];
  trashed: boolean;
}

export interface UploadInput {
  name: string;
  parentId: string;
  mime: string;
  size: number;
  stream: Readable;
  chunkBytes?: number;
  signal?: AbortSignal;
  /** Called after each chunk Drive accepted, with the bytes it holds so far. */
  onProgress?: (bytes: number) => void;
}

export interface UploadResult {
  id: string;
  /** MD5 of the bytes read from the stream, lowercase hex. */
  md5: string;
  bytes: number;
}

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const MAX_RETRY_AFTER_MS = 30_000;

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** A Drive search string literal: backslashes and quotes escaped. */
function literal(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await response.json();
    return body !== null && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The Drive error's reason (`storageQuotaExceeded`, …) and message, without anything secret. */
async function errorOf(response: Response): Promise<{ reason: string | null; message: string }> {
  const body = await readJson(response);
  const error = body.error;
  if (typeof error === "string") {
    return { reason: error, message: error };
  }
  if (error !== null && typeof error === "object") {
    const fields = error as { message?: unknown; errors?: { reason?: unknown }[] };
    const reason = fields.errors?.[0]?.reason;
    return {
      reason: typeof reason === "string" ? reason : null,
      message: typeof fields.message === "string" ? fields.message.slice(0, 300) : "",
    };
  }
  return { reason: null, message: "" };
}

async function failure(response: Response, what: string): Promise<DriveApiError> {
  const { reason, message } = await errorOf(response);
  const detail = message === "" ? `HTTP ${response.status}` : message;
  if (reason === "invalid_grant") {
    return new DriveApiError("invalid_grant", "Google refused the stored access.", response.status);
  }
  if (response.status === 401) {
    return new DriveApiError("unauthorized", `${what}: ${detail}`, 401);
  }
  if (response.status === 404) {
    return new DriveApiError("not_found", `${what}: not found`, 404);
  }
  if (reason === "storageQuotaExceeded" || reason === "quotaExceeded") {
    return new DriveApiError("drive_quota", "Google Drive is full.", response.status);
  }
  if (RETRY_STATUSES.has(response.status)) {
    return new DriveApiError("drive_unavailable", `${what}: ${detail}`, response.status);
  }
  return new DriveApiError("bad_request", `${what}: ${detail}`, response.status);
}

function isRateLimited(status: number, reason: string | null): boolean {
  return (
    RETRY_STATUSES.has(status) ||
    (status === 403 && (reason === "userRateLimitExceeded" || reason === "rateLimitExceeded"))
  );
}

function toFile(body: Record<string, unknown>): DriveFile {
  const size = typeof body.size === "string" ? Number(body.size) : null;
  return {
    id: String(body.id ?? ""),
    name: String(body.name ?? ""),
    md5Checksum: typeof body.md5Checksum === "string" ? body.md5Checksum.toLowerCase() : null,
    size: size !== null && Number.isFinite(size) ? size : null,
    parents: Array.isArray(body.parents) ? body.parents.map(String) : [],
    trashed: body.trashed === true,
  };
}

export type DriveClient = ReturnType<typeof createDriveClient>;

export function createDriveClient(options: DriveClientOptions = {}) {
  const doFetch: DriveFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const retryDelayMs = options.retryDelayMs ?? 1_000;
  const maxAttempts = options.maxAttempts ?? 4;

  /** Sends a request, retrying 429, 5xx and network failures with backoff. */
  async function send(
    url: string,
    init: RequestInit,
    what: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    let lastError: DriveApiError | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let response: Response;
      try {
        response = await doFetch(url, { ...init, ...(signal === undefined ? {} : { signal }) });
      } catch (error) {
        if (signal?.aborted) {
          throw error;
        }
        lastError = new DriveApiError("drive_unavailable", `${what}: Google did not answer`);
        if (attempt < maxAttempts) {
          await wait(retryDelayMs * 2 ** (attempt - 1), signal);
        }
        continue;
      }
      if (response.ok || response.status === 308) {
        return response;
      }
      const copy = response.clone();
      const { reason } = await errorOf(copy);
      if (attempt < maxAttempts && isRateLimited(response.status, reason)) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const delay =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, MAX_RETRY_AFTER_MS)
            : retryDelayMs * 2 ** (attempt - 1);
        await response.body?.cancel();
        await wait(delay, signal);
        continue;
      }
      throw await failure(response, what);
    }
    throw lastError ?? new DriveApiError("drive_unavailable", `${what}: Google did not answer`);
  }

  function bearer(token: string): Record<string, string> {
    return { authorization: `Bearer ${token}` };
  }

  async function tokenRequest(form: Record<string, string>, what: string): Promise<TokenSet> {
    const response = await send(
      GOOGLE_TOKEN_URL,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form).toString(),
      },
      what,
    );
    const body = await readJson(response);
    if (typeof body.access_token !== "string" || body.access_token === "") {
      throw new DriveApiError("bad_request", `${what}: no access token in the answer`);
    }
    return {
      accessToken: body.access_token,
      expiresInSeconds: typeof body.expires_in === "number" ? body.expires_in : 3600,
      refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
      scopes: typeof body.scope === "string" ? body.scope.split(/\s+/).filter(Boolean) : [],
    };
  }

  async function filesGet(token: string, fileId: string, fields: string, signal?: AbortSignal) {
    try {
      const response = await send(
        `${DRIVE_API_URL}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(fields)}&supportsAllDrives=true`,
        { method: "GET", headers: bearer(token) },
        "files.get",
        signal,
      );
      return toFile(await readJson(response));
    } catch (error) {
      if (error instanceof DriveApiError && error.code === "not_found") {
        return null;
      }
      throw error;
    }
  }

  return {
    /** Google's consent URL: `drive.file` only, offline access, a fresh consent and PKCE S256. */
    authorizeUrl(input: {
      clientId: string;
      redirectUri: string;
      state: string;
      codeChallenge: string;
    }): string {
      const url = new URL(GOOGLE_AUTH_URL);
      url.searchParams.set("client_id", input.clientId);
      url.searchParams.set("redirect_uri", input.redirectUri);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", DRIVE_OAUTH_SCOPES.join(" "));
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
      url.searchParams.set("state", input.state);
      url.searchParams.set("code_challenge", input.codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      return url.toString();
    },

    exchangeCode(input: {
      clientId: string;
      clientSecret: string;
      code: string;
      redirectUri: string;
      codeVerifier: string;
    }): Promise<TokenSet> {
      return tokenRequest(
        {
          grant_type: "authorization_code",
          client_id: input.clientId,
          client_secret: input.clientSecret,
          code: input.code,
          redirect_uri: input.redirectUri,
          code_verifier: input.codeVerifier,
        },
        "token exchange",
      );
    },

    refreshAccessToken(input: {
      clientId: string;
      clientSecret: string;
      refreshToken: string;
    }): Promise<TokenSet> {
      return tokenRequest(
        {
          grant_type: "refresh_token",
          client_id: input.clientId,
          client_secret: input.clientSecret,
          refresh_token: input.refreshToken,
        },
        "token refresh",
      );
    },

    /** Revokes a token at Google. Best effort: failures are swallowed. */
    async revoke(token: string): Promise<boolean> {
      try {
        const response = await doFetch(GOOGLE_REVOKE_URL, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token }).toString(),
        });
        await response.body?.cancel();
        return response.ok;
      } catch {
        return false;
      }
    },

    async userinfo(token: string): Promise<DriveUser> {
      const response = await send(
        GOOGLE_USERINFO_URL,
        { method: "GET", headers: bearer(token) },
        "userinfo",
      );
      const body = await readJson(response);
      if (typeof body.sub !== "string" || typeof body.email !== "string") {
        throw new DriveApiError("bad_request", "userinfo: no account id or email in the answer");
      }
      return {
        sub: body.sub,
        email: body.email,
        name: typeof body.name === "string" && body.name !== "" ? body.name : null,
      };
    },

    /** The Drive's storage quota; `limit` is null on a plan without one. */
    async quota(token: string): Promise<{ limitBytes: number | null; usageBytes: number }> {
      const response = await send(
        `${DRIVE_API_URL}/about?fields=storageQuota`,
        { method: "GET", headers: bearer(token) },
        "about.get",
      );
      const body = await readJson(response);
      const quota = (body.storageQuota ?? {}) as { limit?: unknown; usage?: unknown };
      const limit = typeof quota.limit === "string" ? Number(quota.limit) : null;
      const usage = typeof quota.usage === "string" ? Number(quota.usage) : 0;
      return {
        limitBytes: limit !== null && Number.isFinite(limit) ? limit : null,
        usageBytes: Number.isFinite(usage) ? usage : 0,
      };
    },

    /** The id of the folder `name` directly in `parentId` (`root` for the top), or null. */
    async findFolder(token: string, name: string, parentId: string, signal?: AbortSignal) {
      const q = [
        `name = ${literal(name)}`,
        `${literal(parentId)} in parents`,
        `mimeType = ${literal(DRIVE_FOLDER_MIME)}`,
        "trashed = false",
      ].join(" and ");
      const response = await send(
        `${DRIVE_API_URL}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent("files(id,name)")}&pageSize=10&spaces=drive`,
        { method: "GET", headers: bearer(token) },
        "files.list",
        signal,
      );
      const body = await readJson(response);
      const files = Array.isArray(body.files) ? (body.files as Record<string, unknown>[]) : [];
      const first = files[0];
      return first === undefined ? null : String(first.id);
    },

    async createFolder(token: string, name: string, parentId: string, signal?: AbortSignal) {
      const response = await send(
        `${DRIVE_API_URL}/files?fields=id`,
        {
          method: "POST",
          headers: { ...bearer(token), "content-type": "application/json; charset=UTF-8" },
          body: JSON.stringify({ name, mimeType: DRIVE_FOLDER_MIME, parents: [parentId] }),
        },
        "files.create",
        signal,
      );
      const body = await readJson(response);
      if (typeof body.id !== "string") {
        throw new DriveApiError("bad_request", "files.create: no folder id in the answer");
      }
      return body.id;
    },

    /** A file's name, checksum, size and parents; null when it is gone or not visible. */
    getFile(token: string, fileId: string, signal?: AbortSignal): Promise<DriveFile | null> {
      return filesGet(token, fileId, "id,name,md5Checksum,size,parents,trashed", signal);
    },

    /**
     * Whether `fileId` sits under `rootId`: its parents are followed up to `maxDepth` levels.
     * False when the chain ends elsewhere, or a folder cannot be read.
     */
    async isInsideFolder(
      token: string,
      fileId: string,
      rootId: string,
      maxDepth = 12,
    ): Promise<boolean> {
      let frontier = [fileId];
      const seen = new Set<string>();
      for (let depth = 0; depth < maxDepth && frontier.length > 0; depth += 1) {
        const next: string[] = [];
        for (const id of frontier) {
          const file = await filesGet(token, id, "id,parents");
          if (file === null) {
            continue;
          }
          for (const parent of file.parents) {
            if (parent === rootId) {
              return true;
            }
            if (!seen.has(parent)) {
              seen.add(parent);
              next.push(parent);
            }
          }
        }
        frontier = next;
      }
      return false;
    },

    /** Streams a file's bytes. `range` is passed through (`bytes=0-99`). */
    async download(
      token: string,
      fileId: string,
      options: { range?: string; signal?: AbortSignal } = {},
    ): Promise<Response> {
      return send(
        `${DRIVE_API_URL}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
        {
          method: "GET",
          headers: {
            ...bearer(token),
            ...(options.range === undefined ? {} : { range: options.range }),
          },
        },
        "files.get media",
        options.signal,
      );
    },

    /** Deletes a file for good (it skips the trash). A file already gone counts as deleted. */
    async deleteFile(token: string, fileId: string, signal?: AbortSignal): Promise<void> {
      try {
        const response = await send(
          `${DRIVE_API_URL}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
          { method: "DELETE", headers: bearer(token) },
          "files.delete",
          signal,
        );
        await response.body?.cancel();
      } catch (error) {
        if (error instanceof DriveApiError && error.code === "not_found") {
          return;
        }
        throw error;
      }
    },

    /**
     * Uploads `stream` with a resumable upload, `chunkBytes` at a time, computing its MD5 on the
     * way. A chunk that fails is sent again from the offset Drive reports it holds.
     */
    async upload(token: string, input: UploadInput): Promise<UploadResult> {
      const chunkBytes = Math.max(
        DRIVE_CHUNK_UNIT,
        Math.floor((input.chunkBytes ?? DEFAULT_DRIVE_CHUNK_BYTES) / DRIVE_CHUNK_UNIT) *
          DRIVE_CHUNK_UNIT,
      );
      const start = await send(
        `${DRIVE_UPLOAD_URL}?uploadType=resumable&fields=id&supportsAllDrives=true`,
        {
          method: "POST",
          headers: {
            ...bearer(token),
            "content-type": "application/json; charset=UTF-8",
            "x-upload-content-type": input.mime,
            "x-upload-content-length": String(input.size),
          },
          body: JSON.stringify({
            name: input.name,
            parents: [input.parentId],
            mimeType: input.mime,
          }),
        },
        "upload start",
        input.signal,
      );
      await start.body?.cancel();
      const session = start.headers.get("location");
      if (session === null || session === "") {
        throw new DriveApiError("upload_failed", "Drive gave no upload session");
      }

      const total = input.size;
      const md5 = createHash("md5");
      let sent = 0;
      let fileId: string | null = null;

      /** Bytes Drive holds, from a 308's `Range: bytes=0-N`. */
      const heldFrom = (response: Response): number => {
        const range = response.headers.get("range");
        const match = range === null ? null : /bytes=0-(\d+)/.exec(range);
        return match?.[1] === undefined ? 0 : Number(match[1]) + 1;
      };

      const putChunk = async (chunk: Buffer, offset: number): Promise<void> => {
        let from = offset;
        for (let attempt = 1; from < offset + chunk.length; attempt += 1) {
          const part = chunk.subarray(from - offset);
          const end = from + part.length - 1;
          let response: Response | null = null;
          try {
            response = await doFetch(session, {
              method: "PUT",
              headers: {
                "content-length": String(part.length),
                "content-range": `bytes ${from}-${end}/${total}`,
              },
              body: part,
              ...(input.signal === undefined ? {} : { signal: input.signal }),
            });
          } catch (error) {
            if (input.signal?.aborted) {
              throw error;
            }
          }
          if (response !== null && (response.status === 200 || response.status === 201)) {
            const body = await readJson(response);
            fileId = typeof body.id === "string" ? body.id : null;
            from = offset + chunk.length;
            break;
          }
          if (response !== null && response.status === 308) {
            await response.body?.cancel();
            from = Math.max(from, heldFrom(response));
            continue;
          }
          if (response !== null && !RETRY_STATUSES.has(response.status)) {
            throw await failure(response, "upload chunk");
          }
          await response?.body?.cancel();
          if (attempt >= maxAttempts) {
            throw new DriveApiError("drive_unavailable", "upload chunk: Google kept failing");
          }
          await wait(retryDelayMs * 2 ** (attempt - 1), input.signal);
          // Ask Drive how much it holds before sending the rest again.
          const status = await doFetch(session, {
            method: "PUT",
            headers: { "content-length": "0", "content-range": `bytes */${total}` },
            ...(input.signal === undefined ? {} : { signal: input.signal }),
          }).catch(() => null);
          if (status !== null && status.status === 308) {
            await status.body?.cancel();
            from = Math.max(offset, heldFrom(status));
          } else if (status !== null && (status.status === 200 || status.status === 201)) {
            const body = await readJson(status);
            fileId = typeof body.id === "string" ? body.id : null;
            from = offset + chunk.length;
          } else {
            await status?.body?.cancel();
          }
        }
        input.onProgress?.(offset + chunk.length);
      };

      let pending: Buffer[] = [];
      let pendingBytes = 0;
      for await (const piece of input.stream) {
        const buffer = Buffer.isBuffer(piece) ? piece : Buffer.from(piece as Uint8Array);
        md5.update(buffer);
        pending.push(buffer);
        pendingBytes += buffer.length;
        while (pendingBytes >= chunkBytes && sent + pendingBytes < total) {
          const joined = Buffer.concat(pending);
          const chunk = joined.subarray(0, chunkBytes);
          await putChunk(chunk, sent);
          sent += chunk.length;
          pending = [joined.subarray(chunkBytes)];
          pendingBytes = pending[0]?.length ?? 0;
        }
      }
      const last = Buffer.concat(pending);
      if (sent + last.length !== total) {
        throw new DriveApiError(
          "upload_failed",
          `The stored file has ${sent + last.length} bytes, not ${total}`,
        );
      }
      await putChunk(last, sent);
      sent += last.length;
      if (fileId === null) {
        throw new DriveApiError("upload_failed", "Drive did not confirm the upload");
      }
      return { id: fileId, md5: md5.digest("hex"), bytes: sent };
    },
  };
}
