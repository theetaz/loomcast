import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { LiveEvent } from "@loomcast/contracts";
import {
  assets,
  channels,
  contentItems,
  contentVersions,
  type Database,
  scheduledPosts,
} from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { getGlobalDispatcher, type Interceptable, MockAgent, setGlobalDispatcher } from "undici";
import type { ModuleDeps } from "../src/deps";
import type { DriveConfig } from "../src/env";
import type { Alert } from "../src/lib/alerts";
import { createS3Storage, type S3Storage } from "../src/lib/storage";
import type { ThumbnailMaker } from "../src/modules/archive/thumbnail";
import { testKeyring } from "./publisher-support";
import { fakeStorageTarget, plantObject, type StorageTarget } from "./storage-support";
import {
  createTestApp,
  createTestClock,
  insertUser,
  insertWorkspace,
  login,
  send,
  type TestApp,
} from "./support";

// Archive tests run against the in-process fake S3 (never the shared SeaweedFS, whose public
// bucket the sweep would empty) and a fake Google: OAuth, userinfo and Drive v3 answered by an
// undici `MockAgent`, so `fetch` never leaves the process. Credentials are random per run.

export const OAUTH_ORIGIN = "https://oauth2.googleapis.com";
export const USERINFO_ORIGIN = "https://openidconnect.googleapis.com";
export const DRIVE_ORIGIN = "https://www.googleapis.com";
export const FOLDER_MIME = "application/vnd.google-apps.folder";
export const DAY = 24 * 60 * 60_000;

export interface FakeFile {
  id: string;
  name: string;
  mime: string;
  parents: string[];
  body: Buffer | null;
  trashed: boolean;
}

export interface SeenCall {
  method: string;
  origin: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
}

export interface FakeAccount {
  sub: string;
  email: string;
  name: string;
}

function headersOf(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (raw === null || raw === undefined) return out;
  if (Array.isArray(raw)) {
    for (let index = 0; index + 1 < raw.length; index += 2) {
      out[String(raw[index]).toLowerCase()] = String(raw[index + 1]);
    }
    return out;
  }
  if (raw instanceof Headers) {
    raw.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    out[key.toLowerCase()] = String(value);
  }
  return out;
}

async function bodyOf(raw: unknown): Promise<Buffer> {
  if (raw === null || raw === undefined) return Buffer.alloc(0);
  if (typeof raw === "string") return Buffer.from(raw);
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  if (typeof raw === "object" && Symbol.asyncIterator in raw) {
    const chunks: Buffer[] = [];
    for await (const chunk of raw as AsyncIterable<Uint8Array | string>) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  throw new Error("the fake Google cannot read this request body");
}

function md5(body: Buffer): string {
  return createHash("md5").update(body).digest("hex");
}

interface Reply {
  status?: number;
  body?: unknown;
  raw?: Buffer;
  headers?: Record<string, string>;
}

/** A fake Google account server with one Drive. */
export function createFakeGoogle(agent: MockAgent) {
  const files = new Map<string, FakeFile>();
  const codes = new Map<string, { account: FakeAccount; scopes: string[]; verifier?: string }>();
  const refreshTokens = new Map<string, FakeAccount>();
  const accessTokens = new Map<string, FakeAccount>();
  const uploads = new Map<
    string,
    { name: string; mime: string; parents: string[]; total: number; chunks: Buffer[] }
  >();
  const calls: SeenCall[] = [];
  const knobs = {
    /** File ids whose reported md5 is wrong. */
    wrongMd5: new Set<string>(),
    /** Every next upload reports a wrong md5. */
    corruptUploads: false,
    /** The next chunk PUT answers 503 once. */
    failNextChunk: false,
    /** Revoked refresh tokens answer invalid_grant. */
    revoked: new Set<string>(),
    /** Token exchanges omit the refresh token. */
    noRefreshToken: false,
    /** Scopes granted on the next code exchange, when set. */
    grantedScopes: null as string[] | null,
  };

  function record(
    origin: string,
    options: { method?: unknown; path?: unknown; headers?: unknown },
  ): SeenCall {
    const [path = "", search = ""] = String(options.path).split("?");
    const call = {
      method: String(options.method),
      origin,
      path,
      query: new URLSearchParams(search),
      headers: headersOf(options.headers),
    };
    calls.push(call);
    return call;
  }

  function authed(call: SeenCall): FakeAccount | null {
    const header = call.headers.authorization ?? "";
    return accessTokens.get(header.replace(/^Bearer /, "")) ?? null;
  }

  function newAccess(account: FakeAccount): string {
    const token = `access-${randomBytes(12).toString("hex")}`;
    accessTokens.set(token, account);
    return token;
  }

  function serve(
    pool: Interceptable,
    origin: string,
    handler: (call: SeenCall, body: Buffer) => Reply,
  ) {
    pool
      .intercept({ method: /.*/, path: () => true })
      .reply(async (options) => {
        const call = record(origin, options);
        const reply = handler(call, await bodyOf(options.body));
        const data = reply.raw ?? (reply.body === undefined ? "" : JSON.stringify(reply.body));
        return {
          statusCode: reply.status ?? 200,
          data,
          responseOptions: {
            headers: {
              ...(reply.raw === undefined ? { "content-type": "application/json" } : {}),
              ...(reply.headers ?? {}),
            },
          },
        };
      })
      .persist();
  }

  serve(agent.get(OAUTH_ORIGIN), OAUTH_ORIGIN, (call, body): Reply => {
    const form = new URLSearchParams(body.toString("utf8"));
    if (call.path === "/revoke") {
      const token = form.get("token") ?? "";
      knobs.revoked.add(token);
      return { body: {} };
    }
    if (call.path !== "/token") return { status: 404, body: { error: "not_found" } };
    if (form.get("grant_type") === "authorization_code") {
      const code = codes.get(form.get("code") ?? "");
      if (code === undefined) return { status: 400, body: { error: "invalid_grant" } };
      codes.delete(form.get("code") ?? "");
      code.verifier = form.get("code_verifier") ?? undefined;
      lastExchange = { form, verifier: code.verifier ?? null };
      const refresh = `refresh-${randomBytes(12).toString("hex")}`;
      refreshTokens.set(refresh, code.account);
      return {
        body: {
          access_token: newAccess(code.account),
          expires_in: 3600,
          token_type: "Bearer",
          scope: (knobs.grantedScopes ?? code.scopes).join(" "),
          ...(knobs.noRefreshToken ? {} : { refresh_token: refresh }),
        },
      };
    }
    if (form.get("grant_type") === "refresh_token") {
      const refresh = form.get("refresh_token") ?? "";
      const account = refreshTokens.get(refresh);
      if (account === undefined || knobs.revoked.has(refresh)) {
        return { status: 400, body: { error: "invalid_grant", error_description: "Bad Request" } };
      }
      return { body: { access_token: newAccess(account), expires_in: 3600, token_type: "Bearer" } };
    }
    return { status: 400, body: { error: "unsupported_grant_type" } };
  });

  serve(agent.get(USERINFO_ORIGIN), USERINFO_ORIGIN, (call): Reply => {
    const account = authed(call);
    if (account === null) return { status: 401, body: { error: "invalid_token" } };
    return { body: { sub: account.sub, email: account.email, name: account.name } };
  });

  function metaOf(file: FakeFile) {
    return {
      id: file.id,
      name: file.name,
      mimeType: file.mime,
      parents: file.parents,
      trashed: file.trashed,
      ...(file.body === null
        ? {}
        : {
            md5Checksum: knobs.wrongMd5.has(file.id) ? "0".repeat(32) : md5(file.body),
            size: String(file.body.length),
          }),
    };
  }

  function createFile(input: Omit<FakeFile, "id" | "trashed">): FakeFile {
    const file = { ...input, id: `file-${randomBytes(8).toString("hex")}`, trashed: false };
    files.set(file.id, file);
    return file;
  }

  serve(agent.get(DRIVE_ORIGIN), DRIVE_ORIGIN, (call, body): Reply => {
    // Resumable session URIs carry their own authority, as Google's do.
    const session = call.path === "/upload/drive/v3/files" && call.method === "PUT";
    if (!session && authed(call) === null) {
      return { status: 401, body: { error: { code: 401, message: "Invalid Credentials" } } };
    }
    const upload = call.path === "/upload/drive/v3/files";
    if (upload && call.method === "POST") {
      const meta = JSON.parse(body.toString("utf8")) as {
        name: string;
        parents: string[];
        mimeType: string;
      };
      const id = randomBytes(8).toString("hex");
      uploads.set(id, {
        name: meta.name,
        mime: meta.mimeType,
        parents: meta.parents,
        total: Number(call.headers["x-upload-content-length"]),
        chunks: [],
      });
      return {
        headers: {
          location: `${DRIVE_ORIGIN}/upload/drive/v3/files?uploadType=resumable&upload_id=${id}`,
        },
        body: {},
      };
    }
    if (upload && call.method === "PUT") {
      const session = uploads.get(call.query.get("upload_id") ?? "");
      if (session === undefined) return { status: 404, body: { error: { code: 404 } } };
      const received = session.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const range = call.headers["content-range"] ?? "";
      const held = () =>
        received + 0 > 0 ? { range: `bytes=0-${received - 1}` } : ({} as Record<string, string>);
      if (range.startsWith("bytes */")) {
        return { status: 308, headers: held() };
      }
      if (knobs.failNextChunk) {
        knobs.failNextChunk = false;
        return { status: 503, body: { error: { code: 503, message: "Backend Error" } } };
      }
      const match = /bytes (\d+)-(\d+)\/(\d+)/.exec(range);
      if (match === null || Number(match[1]) !== received) {
        return { status: 400, body: { error: { code: 400, message: "bad range" } } };
      }
      session.chunks.push(body);
      const now = received + body.length;
      if (now < session.total) {
        return { status: 308, headers: { range: `bytes=0-${now - 1}` } };
      }
      const file = createFile({
        name: session.name,
        mime: session.mime,
        parents: session.parents,
        body: Buffer.concat(session.chunks),
      });
      if (knobs.corruptUploads) knobs.wrongMd5.add(file.id);
      return { body: { id: file.id } };
    }
    if (call.path === "/drive/v3/about") {
      const usage = [...files.values()].reduce((sum, file) => sum + (file.body?.length ?? 0), 0);
      return { body: { storageQuota: { limit: "100000000000", usage: String(usage) } } };
    }
    if (call.path === "/drive/v3/files" && call.method === "GET") {
      const q = call.query.get("q") ?? "";
      const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1");
      const parent = /'([^']+)' in parents/.exec(q)?.[1];
      const found = [...files.values()].filter(
        (file) =>
          !file.trashed &&
          file.mime === FOLDER_MIME &&
          file.name === name &&
          file.parents.includes(parent ?? ""),
      );
      return { body: { files: found.map((file) => ({ id: file.id, name: file.name })) } };
    }
    if (call.path === "/drive/v3/files" && call.method === "POST") {
      const meta = JSON.parse(body.toString("utf8")) as {
        name: string;
        mimeType: string;
        parents: string[];
      };
      const file = createFile({
        name: meta.name,
        mime: meta.mimeType,
        parents: meta.parents,
        body: null,
      });
      return { body: { id: file.id } };
    }
    const fileMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(call.path);
    if (fileMatch?.[1] !== undefined) {
      const file = files.get(decodeURIComponent(fileMatch[1]));
      if (file === undefined) {
        return { status: 404, body: { error: { code: 404, message: "File not found" } } };
      }
      if (call.method === "DELETE") {
        files.delete(file.id);
        return { status: 204 };
      }
      if (call.query.get("alt") === "media") {
        const bytes = file.body ?? Buffer.alloc(0);
        const range = /bytes=(\d+)-(\d*)/.exec(call.headers.range ?? "");
        if (range !== null) {
          const start = Number(range[1]);
          const end = range[2] === "" ? bytes.length - 1 : Number(range[2]);
          return {
            status: 206,
            raw: bytes.subarray(start, end + 1),
            headers: {
              "content-type": file.mime,
              "content-range": `bytes ${start}-${end}/${bytes.length}`,
              "content-length": String(end - start + 1),
            },
          };
        }
        return {
          raw: bytes,
          headers: { "content-type": file.mime, "content-length": String(bytes.length) },
        };
      }
      return { body: metaOf(file) };
    }
    return { status: 404, body: { error: { code: 404, message: "Not found" } } };
  });

  let lastExchange: { form: URLSearchParams; verifier: string | null } | null = null;

  return {
    files,
    calls,
    knobs,
    get lastExchange() {
      return lastExchange;
    },
    /** A code Google would send back for `account` after consent. */
    issueCode(account: FakeAccount, scopes: string[]): string {
      const code = `code-${randomBytes(12).toString("hex")}`;
      codes.set(code, { account, scopes });
      return code;
    },
    /** The full path of a file from the Drive top, by names. */
    pathOf(fileId: string): string {
      const names: string[] = [];
      let current = files.get(fileId);
      while (current !== undefined) {
        names.unshift(current.name);
        current = files.get(current.parents[0] ?? "");
      }
      return names.join("/");
    },
    /** A folder created outside Loomcast's archive folder. */
    strayFolder(name = "Elsewhere"): string {
      return createFile({ name, mime: FOLDER_MIME, parents: ["root"], body: null }).id;
    },
    contentFiles(): FakeFile[] {
      return [...files.values()].filter((file) => file.body !== null);
    },
  };
}

export type FakeGoogle = ReturnType<typeof createFakeGoogle>;

export const fakeThumbnails: ThumbnailMaker = async () => ({
  ok: true,
  webp: Buffer.concat([Buffer.from("RIFF"), randomBytes(64)]),
});

export interface ArchiveHarness {
  testDb: TestDb;
  db: Database;
  t: TestApp;
  deps: ModuleDeps;
  target: StorageTarget;
  storage: S3Storage;
  google: FakeGoogle;
  agent: MockAgent;
  drive: DriveConfig;
  owner: { id: string; cookie: string };
  admin: { id: string; cookie: string };
  account: FakeAccount;
  workspaceId: string;
  live: LiveEvent[];
  /** Connects Drive through the real start and callback routes. */
  connect(account?: FakeAccount): Promise<Response>;
  /** Runs due scheduled tasks until none is left. */
  drain(): Promise<void>;
  close(): Promise<void>;
}

export function fakeAccount(): FakeAccount {
  const id = randomBytes(6).toString("hex");
  return { sub: `sub-${id}`, email: `owner-${id}@example.test`, name: "Owner" };
}

export async function createArchiveHarness(
  options: {
    thumbnails?: ThumbnailMaker;
    drive?: boolean;
    now?: Date;
    backupDir?: string;
    alert?: (alert: Alert) => void;
  } = {},
): Promise<ArchiveHarness> {
  const testDb = await createTestDb();
  const target = await fakeStorageTarget();
  const storage = createS3Storage(target.config);
  const drive: DriveConfig = {
    clientId: `client-${randomBytes(8).toString("hex")}.apps.example.test`,
    clientSecret: `secret-${randomBytes(16).toString("hex")}`,
    redirectBase: "http://localhost:5173",
    allowedOrigins: ["http://127.0.0.1:61234"],
  };
  let deps: ModuleDeps | undefined;
  const t = createTestApp(testDb.db, {
    clock: createTestClock(options.now ?? new Date()),
    config: {
      encryption: testKeyring(),
      storage: target.config,
      drive: options.drive === false ? null : drive,
      backupDir: options.backupDir ?? null,
    },
    storage,
    ...(options.alert === undefined ? {} : { alert: options.alert }),
    archive: {
      thumbnails: options.thumbnails ?? fakeThumbnails,
      chunkBytes: 256 * 1024,
      retryDelayMs: 1,
    },
    modules: [
      (app, moduleDeps) => {
        deps = moduleDeps;
        return app;
      },
    ],
  });
  if (deps === undefined) throw new Error("module deps were not captured");
  const live: LiveEvent[] = [];
  t.bus.subscribeLive((event) => {
    live.push(event);
  });
  const ownerRow = await insertUser(testDb.db, { role: "owner" });
  const adminRow = await insertUser(testDb.db, { role: "admin" });
  const owner = { id: ownerRow.id, cookie: (await login(t.app, ownerRow.email)).cookie };
  const admin = { id: adminRow.id, cookie: (await login(t.app, adminRow.email)).cookie };
  const workspaceId = await insertWorkspace(testDb.db, { createdBy: ownerRow.id, name: "Cutaway" });

  const previous = getGlobalDispatcher();
  const agent = new MockAgent();
  agent.disableNetConnect();
  agent.enableNetConnect(/^127\.0\.0\.1(:\d+)?$/);
  setGlobalDispatcher(agent);
  const google = createFakeGoogle(agent);
  const account = fakeAccount();
  const scheduler = deps.scheduler;

  return {
    testDb,
    db: testDb.db,
    t,
    deps,
    target,
    storage,
    google,
    agent,
    drive,
    owner,
    admin,
    account,
    workspaceId,
    live,
    async connect(who = account) {
      const start = await send(t.app, "GET", "/api/drive/connect/start", { cookie: owner.cookie });
      const location = new URL(start.headers.get("location") ?? "");
      const state = location.searchParams.get("state") ?? "";
      const code = google.issueCode(who, (location.searchParams.get("scope") ?? "").split(" "));
      return send(
        t.app,
        "GET",
        `/api/drive/connect/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(code)}&scope=${encodeURIComponent(location.searchParams.get("scope") ?? "")}`,
        { cookie: owner.cookie },
      );
    },
    async drain() {
      for (let round = 0; round < 20; round += 1) {
        const claimed = await scheduler.tick();
        await scheduler.idle();
        if (claimed === 0) return;
      }
    },
    async close() {
      setGlobalDispatcher(previous);
      await agent.close();
      storage.destroy();
      await t.deps.lifecycle.close();
      await target.close();
      await testDb.drop();
    },
  };
}

export interface SeededPost {
  itemId: string;
  versionId: string;
  assetId: string;
  storageKey: string;
  body: Buffer;
  channelId: string;
  postId: string;
}

/**
 * An item whose render (planted in the fake S3) one post used: `published` (with `publishedAt`
 * `daysAgo` before `now`), or another status scheduled `daysAgo` before `now`.
 */
export async function seedPost(
  h: ArchiveHarness,
  values: {
    status?: "published" | "failed" | "cancelled" | "missed" | "queued" | "planned";
    daysAgo?: number;
    bytes?: number;
    storageKey?: string;
    body?: Buffer;
    workspaceId?: string;
    title?: string;
    kind?: "render" | "media";
    attempts?: number;
  } = {},
): Promise<SeededPost> {
  const now = h.t.clock.now();
  const workspaceId = values.workspaceId ?? h.workspaceId;
  const body = values.body ?? randomBytes(values.bytes ?? 1_200_000);
  const sha256 = createHash("sha256").update(body).digest("hex");
  const itemId = randomUUID();
  const versionId = randomUUID();
  const storageKey =
    values.storageKey ?? `projects/${workspaceId}/items/${itemId}/render/${sha256}.mp4`;
  const at = new Date(now.getTime() - (values.daysAgo ?? 40) * DAY);
  const status = values.status ?? "published";
  return h.db.transaction(async (tx) => {
    await tx.insert(contentItems).values({
      id: itemId,
      workspaceId,
      title: values.title ?? "Morning Reel: Coffee & Code",
      createdVia: "ui",
      currentVersionId: versionId,
      state: "published",
    });
    await tx.insert(contentVersions).values({
      id: versionId,
      itemId,
      versionNo: 1,
      stage: "render",
      createdVia: "system",
    });
    const [asset] = await tx
      .insert(assets)
      .values({
        workspaceId,
        itemId,
        kind: values.kind ?? "render",
        status: "ready",
        bucket: h.target.config.bucket,
        storageKey,
        filename: "morning-reel.mp4",
        mime: "video/mp4",
        bytes: body.length,
        sha256,
        durationMs: 30_000,
        finalizedAt: now,
      })
      .returning();
    if (asset === undefined) throw new Error("asset was not inserted");
    if ((values.kind ?? "render") === "render") {
      await tx
        .update(contentVersions)
        .set({ renderAssetId: asset.id })
        .where(eq(contentVersions.id, versionId));
    } else {
      await tx
        .update(contentVersions)
        .set({ media: [{ assetId: asset.id, type: "video" }], format: "reel" })
        .where(eq(contentVersions.id, versionId));
    }
    const [channel] = await tx
      .insert(channels)
      .values({ workspaceId, platform: "instagram", displayName: "Cutaway IG" })
      .returning();
    if (channel === undefined) throw new Error("channel was not inserted");
    const open = status === "planned";
    const [post] = await tx
      .insert(scheduledPosts)
      .values({
        itemId,
        versionId: open ? null : versionId,
        channelId: channel.id,
        scheduledAt: at,
        status,
        publishedAt: status === "published" ? at : null,
        attempts: values.attempts ?? 1,
      })
      .returning();
    if (post === undefined) throw new Error("post was not inserted");
    await plantObject(h.target, storageKey, body, "video/mp4");
    return {
      itemId,
      versionId,
      assetId: asset.id,
      storageKey,
      body,
      channelId: channel.id,
      postId: post.id,
    };
  });
}

/** Whether the fake S3 holds `key` in the private bucket. */
export function hasObject(h: ArchiveHarness, key: string): boolean {
  return h.target.fake?.objects.has(`${h.target.config.bucket}/${key}`) ?? false;
}

export async function assetStatus(h: ArchiveHarness, id: string): Promise<string | undefined> {
  const [row] = await h.db.select({ status: assets.status }).from(assets).where(eq(assets.id, id));
  return row?.status;
}
