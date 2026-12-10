import { createHash, randomBytes } from "node:crypto";
import type { DriveStatus } from "@loomcast/contracts";
import { assetArchives, driveConnections, driveOAuthStates } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { driveConnectionAad, rotateVault, sealedSecretOf } from "../src/lib/vault";
import { driveEnvironment } from "../src/modules/archive";
import {
  type ArchiveHarness,
  createArchiveHarness,
  FOLDER_MIME,
  fakeAccount,
  seedPost,
} from "./archive-support";
import { send } from "./support";

let h: ArchiveHarness;

beforeEach(async () => {
  h = await createArchiveHarness();
});

afterEach(async () => {
  await h.close();
});

async function status(cookie = h.owner.cookie): Promise<Response> {
  return send(h.t.app, "GET", "/api/drive/status", { cookie });
}

describe("drive environment", () => {
  it("writes production to loomcast/ and every other origin to its own folder", () => {
    expect(
      driveEnvironment({ appOrigin: "https://loomcast.prabhavalabs.com", isProduction: true }),
    ).toMatchObject({ rootName: "loomcast", rootPath: "VPS Backups/loomcast/" });
    expect(
      driveEnvironment({ appOrigin: "http://localhost:5176", isProduction: false }),
    ).toMatchObject({
      rootName: "loomcast-localhost",
      rootPath: "VPS Backups/loomcast-localhost/",
    });
    // A production build served over plain HTTP (a local container) never shares production's.
    expect(
      driveEnvironment({ appOrigin: "http://127.0.0.1:8080", isProduction: true }).rootName,
    ).toBe("loomcast-127-0-0-1");
  });
});

describe("drive connection", () => {
  it("is owner-only", async () => {
    expect((await status(h.admin.cookie)).status).toBe(403);
    const start = await send(h.t.app, "GET", "/api/drive/connect/start", {
      cookie: h.admin.cookie,
    });
    expect(start.status).toBe(403);
    const disconnect = await send(h.t.app, "POST", "/api/drive/disconnect", {
      cookie: h.admin.cookie,
    });
    expect(disconnect.status).toBe(403);
  });

  it("reports a server without a Google client as not configured", async () => {
    await h.close();
    h = await createArchiveHarness({ drive: false });
    const body = (await (await status()).json()) as DriveStatus;
    expect(body).toMatchObject({
      configured: false,
      connection: null,
      origin: "http://localhost:5173",
      plannedRootPath: "VPS Backups/loomcast-localhost/",
    });
    const start = await send(h.t.app, "GET", "/api/drive/connect/start", {
      cookie: h.owner.cookie,
    });
    expect(start.headers.get("location")).toBe("/settings/storage?drive_error=not_configured");
  });

  it("asks Google for drive.file only, offline, with consent and PKCE", async () => {
    const start = await send(h.t.app, "GET", "/api/drive/connect/start", {
      cookie: h.owner.cookie,
    });
    expect(start.status).toBe(302);
    const location = new URL(start.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    const scopes = (location.searchParams.get("scope") ?? "").split(" ");
    expect(scopes.filter((scope) => scope.includes("/auth/"))).toEqual([
      "https://www.googleapis.com/auth/drive.file",
    ]);
    expect(location.searchParams.get("access_type")).toBe("offline");
    expect(location.searchParams.get("prompt")).toBe("consent");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("redirect_uri")).toBe(
      "http://localhost:5173/api/drive/connect/callback",
    );
    // The state is stored only as its hash.
    const state = location.searchParams.get("state") ?? "";
    const [row] = await h.db.select().from(driveOAuthStates);
    expect(row?.stateHash).toBe(createHash("sha256").update(state).digest("hex"));
    expect(row?.stateHash).not.toBe(state);
  });

  it("returns to an allowed port forward when the sign-in starts there", async () => {
    const start = await send(h.t.app, "GET", "/api/drive/connect/start", {
      cookie: h.owner.cookie,
      headers: { referer: "http://127.0.0.1:61234/settings/storage" },
    });
    const location = new URL(start.headers.get("location") ?? "");
    expect(location.searchParams.get("redirect_uri")).toBe(
      "http://127.0.0.1:61234/api/drive/connect/callback",
    );
    const other = await send(h.t.app, "GET", "/api/drive/connect/start", {
      cookie: h.owner.cookie,
      headers: { referer: "https://attacker.example.test/" },
    });
    expect(new URL(other.headers.get("location") ?? "").searchParams.get("redirect_uri")).toBe(
      "http://localhost:5173/api/drive/connect/callback",
    );
  });

  it("connects, seals the refresh token and creates this environment's folder", async () => {
    const callback = await h.connect();
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/settings/storage?drive=connected");
    // The PKCE verifier went to Google with the code.
    expect(h.google.lastExchange?.verifier).toMatch(/^[\w-]{64}$/);

    const [row] = await h.db.select().from(driveConnections);
    expect(row).toMatchObject({
      origin: "http://localhost:5173",
      accountEmail: h.account.email,
      status: "active",
      rootFolderPath: "VPS Backups/loomcast-localhost/",
    });
    expect(h.google.pathOf(row?.rootFolderId ?? "")).toBe("VPS Backups/loomcast-localhost");
    expect(h.google.files.get(row?.rootFolderId ?? "")?.mime).toBe(FOLDER_MIME);
    // Sealed, bound to the row; never stored or logged in the clear.
    const sealed = sealedSecretOf(row as NonNullable<typeof row>);
    expect(sealed).not.toBeNull();
    const opened = h.deps.vault.decrypt(
      sealed as NonNullable<typeof sealed>,
      driveConnectionAad(row?.id ?? ""),
    );
    const refresh = String(opened.refreshToken);
    expect(refresh).toMatch(/^refresh-/);
    expect(row?.secretCiphertext?.toString("utf8")).not.toContain(refresh);
    expect(h.t.logs.join("\n")).not.toContain(refresh);

    const body = (await (await status()).json()) as DriveStatus;
    expect(body.connection).toMatchObject({ status: "active", accountEmail: h.account.email });
    expect(body.quota).toEqual({ limitBytes: 100_000_000_000, usageBytes: 0 });
    expect(body.otherEnvironments).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(refresh);
    for (const line of h.t.logs) {
      expect(line).not.toMatch(/access-[0-9a-f]{24}/);
    }
  });

  it("reuses the folders it made when it connects again", async () => {
    await h.connect();
    const [first] = await h.db.select().from(driveConnections);
    await h.connect();
    const rows = await h.db.select().from(driveConnections);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.rootFolderId).toBe(first?.rootFolderId);
    const folders = [...h.google.files.values()].filter((file) => file.name === "VPS Backups");
    expect(folders).toHaveLength(1);
  });

  it("answers a declined, replayed or expired sign-in with its error", async () => {
    const start = await send(h.t.app, "GET", "/api/drive/connect/start", {
      cookie: h.owner.cookie,
    });
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const declined = await send(
      h.t.app,
      "GET",
      `/api/drive/connect/callback?state=${state}&error=access_denied`,
      { cookie: h.owner.cookie },
    );
    expect(declined.headers.get("location")).toBe("/settings/storage?drive_error=access_denied");
    const replayed = await send(
      h.t.app,
      "GET",
      `/api/drive/connect/callback?state=${state}&code=whatever`,
      { cookie: h.owner.cookie },
    );
    expect(replayed.headers.get("location")).toBe("/settings/storage?drive_error=state_invalid");

    const again = await send(h.t.app, "GET", "/api/drive/connect/start", {
      cookie: h.owner.cookie,
    });
    const later = new URL(again.headers.get("location") ?? "").searchParams.get("state") ?? "";
    h.t.clock.advance(11 * 60_000);
    const expired = await send(
      h.t.app,
      "GET",
      `/api/drive/connect/callback?state=${later}&code=whatever`,
      { cookie: h.owner.cookie },
    );
    expect(expired.headers.get("location")).toBe("/settings/storage?drive_error=state_expired");
    expect(await h.db.select().from(driveConnections)).toEqual([]);
  });

  it("refuses a sign-in without the Drive permission or a refresh token", async () => {
    h.google.knobs.grantedScopes = ["openid", "email"];
    const missing = await h.connect();
    expect(missing.headers.get("location")).toBe("/settings/storage?drive_error=scope_missing");
    h.google.knobs.grantedScopes = null;
    h.google.knobs.noRefreshToken = true;
    const noRefresh = await h.connect();
    expect(noRefresh.headers.get("location")).toBe(
      "/settings/storage?drive_error=no_refresh_token",
    );
  });

  it("refuses another Google account while archived files exist", async () => {
    await h.connect();
    const [row] = await h.db.select().from(driveConnections);
    // An archived file made with this connection.
    const seeded = await seedPost(h);
    await h.db.insert(assetArchives).values({
      assetId: seeded.assetId,
      connectionId: row?.id ?? null,
      origin: "http://localhost:5173",
      driveFileId: "file-held",
      drivePath: "VPS Backups/loomcast-localhost/media/x.mp4",
      md5: "a".repeat(32),
      bytes: seeded.body.length,
      archivedAt: new Date(),
    });
    const other = await h.connect(fakeAccount());
    expect(other.headers.get("location")).toBe("/settings/storage?drive_error=account_mismatch");
    const [after] = await h.db.select().from(driveConnections);
    expect(after?.accountEmail).toBe(h.account.email);
  });

  it("disconnects: revokes the token, forgets it and keeps the row", async () => {
    await h.connect();
    const [row] = await h.db.select().from(driveConnections);
    const sealed = sealedSecretOf(row as NonNullable<typeof row>);
    const refresh = String(
      h.deps.vault.decrypt(sealed as NonNullable<typeof sealed>, driveConnectionAad(row?.id ?? ""))
        .refreshToken,
    );
    const response = await send(h.t.app, "POST", "/api/drive/disconnect", {
      cookie: h.owner.cookie,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as DriveStatus;
    expect(body.connection?.status).toBe("disconnected");
    expect(h.google.knobs.revoked.has(refresh)).toBe(true);
    const [after] = await h.db.select().from(driveConnections);
    expect(after?.secretCiphertext).toBeNull();
    expect(after?.status).toBe("disconnected");
  });

  it("marks a revoked connection as needing a reconnect", async () => {
    await h.connect();
    const [row] = await h.db.select().from(driveConnections);
    const sealed = sealedSecretOf(row as NonNullable<typeof row>);
    const refresh = String(
      h.deps.vault.decrypt(sealed as NonNullable<typeof sealed>, driveConnectionAad(row?.id ?? ""))
        .refreshToken,
    );
    h.google.knobs.revoked.add(refresh);
    const body = (await (await status()).json()) as DriveStatus;
    expect(body.quota).toBeNull();
    expect(body.connection?.status).toBe("error");
    expect(body.connection?.lastError?.code).toBe("invalid_grant");
  });
});

describe("environment guard", () => {
  it("lists a connection made on another origin and never uses it", async () => {
    // A production row restored into this (local) database, token and all.
    const productionId = "7d1f3a52-9a1e-4b8e-8c4f-2f6f0e1d3c4b";
    const sealed = h.deps.vault.encrypt(
      { refreshToken: `refresh-${randomBytes(8).toString("hex")}` },
      driveConnectionAad(productionId),
    );
    await h.db.insert(driveConnections).values({
      id: productionId,
      origin: "https://loomcast.prabhavalabs.com",
      accountId: "sub-production",
      accountEmail: "prod-owner@example.test",
      rootFolderId: "folder-production",
      rootFolderPath: "VPS Backups/loomcast/",
      ...sealed,
      connectedAt: new Date(),
    });
    const before = h.google.calls.length;
    const body = (await (await status()).json()) as DriveStatus;
    expect(body.connection).toBeNull();
    expect(body.otherEnvironments).toEqual([
      { origin: "https://loomcast.prabhavalabs.com", accountEmail: "prod-owner@example.test" },
    ]);
    expect(body.quota).toBeNull();

    // No run can start, and Google heard nothing at all.
    const run = await send(h.t.app, "POST", "/api/archive/runs", {
      cookie: h.owner.cookie,
      body: { mode: "live" },
    });
    expect(run.status).toBe(409);
    expect(((await run.json()) as { error: { code: string } }).error.code).toBe(
      "archive_unavailable",
    );
    const enable = await send(h.t.app, "PUT", "/api/archive/settings", {
      cookie: h.owner.cookie,
      body: {
        enabled: true,
        afterDays: 30,
        minBytes: 1_000_000,
        runHourUtc: 3,
        maxGbPerRun: 5,
        publicCopyTtlDays: 14,
        workspaceIds: null,
      },
    });
    expect(enable.status).toBe(400);
    expect(h.google.calls.slice(before)).toEqual([]);
  });
});

describe("vault rotation", () => {
  it("covers Drive connections and Drive sign-in states", async () => {
    await h.connect();
    await send(h.t.app, "GET", "/api/drive/connect/start", { cookie: h.owner.cookie });
    const result = await rotateVault(h.db, h.deps.vault, { dryRun: true });
    expect(result.rows).toBeGreaterThanOrEqual(2);
    const rotated = await rotateVault(h.db, h.deps.vault);
    expect(rotated.reencrypted).toBe(result.rows);
    const [row] = await h.db.select().from(driveConnections);
    const sealed = sealedSecretOf(row as NonNullable<typeof row>);
    expect(
      String(
        h.deps.vault.decrypt(
          sealed as NonNullable<typeof sealed>,
          driveConnectionAad(row?.id ?? ""),
        ).refreshToken,
      ),
    ).toMatch(/^refresh-/);
    const [state] = await h.db
      .select()
      .from(driveOAuthStates)
      .where(eq(driveOAuthStates.userId, h.owner.id));
    expect(state).toBeDefined();
  });
});
