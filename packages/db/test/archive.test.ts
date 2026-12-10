import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  consumeDriveOAuthState,
  purgeExpiredDriveOAuthStates,
  selectArchiveUsage,
} from "../src/queries/archive";
import {
  archiveRuns,
  archiveSettings,
  assets,
  contentVersions,
  driveConnections,
  driveOAuthStates,
} from "../src/schema";
import { createTestDb, type TestDb } from "../src/testing";
import {
  assetValues,
  insertChannel,
  insertContentItem,
  insertPost,
  insertUser,
  insertWorkspace,
  oauthState,
  PG,
  pgError,
  sealedPkce,
  sealedSecret,
} from "./fixtures";

let testDb: TestDb;

beforeAll(async () => {
  testDb = await createTestDb();
});

afterAll(async () => {
  await testDb.drop();
});

const DAY = 24 * 60 * 60_000;

describe("drive_connections", () => {
  function connection(overrides: Partial<typeof driveConnections.$inferInsert> = {}) {
    return {
      origin: `https://env-${randomUUID()}.example.test`,
      accountId: randomUUID(),
      accountEmail: "owner@example.test",
      rootFolderId: "folder-root",
      rootFolderPath: "VPS Backups/loomcast-test/",
      connectedAt: new Date(),
      ...sealedSecret(),
      ...overrides,
    };
  }

  it("keep one row per origin", async () => {
    const values = connection();
    await testDb.db.insert(driveConnections).values(values);
    expect(
      await pgError(testDb.db.insert(driveConnections).values({ ...values, accountId: "other" })),
    ).toEqual({ code: PG.uniqueViolation, constraint: "drive_connections_origin_uq" });
  });

  it("hold a token exactly while not disconnected", async () => {
    expect(
      await pgError(
        testDb.db.insert(driveConnections).values(connection({ status: "disconnected" })),
      ),
    ).toEqual({ code: PG.checkViolation, constraint: "drive_connections_secret_status_ck" });
    expect(
      await pgError(
        testDb.db
          .insert(driveConnections)
          .values(connection({ secretCiphertext: null, secretNonce: null, keyVersion: null })),
      ),
    ).toEqual({ code: PG.checkViolation, constraint: "drive_connections_secret_status_ck" });
    expect(
      await pgError(
        testDb.db.insert(driveConnections).values(connection({ status: "paused" as never })),
      ),
    ).toEqual({ code: PG.checkViolation, constraint: "drive_connections_status_ck" });
  });
});

describe("drive_oauth_states", () => {
  async function insertState(userId: string, expiresAt: Date) {
    const { value, hash } = oauthState();
    await testDb.db.insert(driveOAuthStates).values({
      stateHash: hash,
      userId,
      origin: "http://localhost:5176",
      redirectUri: "http://localhost:5176/api/drive/connect/callback",
      expiresAt,
      createdAt: new Date(expiresAt.getTime() - 10 * 60_000),
      ...sealedPkce(),
    });
    return { value, hash };
  }

  it("are consumed once, by their own user, with the verifier cleared", async () => {
    const user = await insertUser(testDb.db);
    const other = await insertUser(testDb.db);
    const { hash } = await insertState(user.id, new Date(Date.now() + 60_000));

    expect(await consumeDriveOAuthState(testDb.db, { stateHash: hash, userId: other.id })).toEqual({
      ok: false,
      reason: "invalid",
    });
    const consumed = await consumeDriveOAuthState(testDb.db, { stateHash: hash, userId: user.id });
    expect(consumed.ok).toBe(true);
    if (consumed.ok) {
      expect(consumed.row.pkceCiphertext).not.toBeNull();
      expect(consumed.row.redirectUri).toBe("http://localhost:5176/api/drive/connect/callback");
    }
    const [stored] = await testDb.db
      .select()
      .from(driveOAuthStates)
      .where(eq(driveOAuthStates.stateHash, hash));
    expect(stored?.pkceCiphertext).toBeNull();
    expect(stored?.usedAt).not.toBeNull();
    expect(await consumeDriveOAuthState(testDb.db, { stateHash: hash, userId: user.id })).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("tell an expired state from an unknown one, and purge expired ones", async () => {
    const user = await insertUser(testDb.db);
    const { hash } = await insertState(user.id, new Date(Date.now() - 60_000));
    expect(await consumeDriveOAuthState(testDb.db, { stateHash: hash, userId: user.id })).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(await purgeExpiredDriveOAuthStates(testDb.db)).toBeGreaterThanOrEqual(1);
  });
});

describe("archive_settings and archive_runs", () => {
  it("keep a single settings row within its ranges", async () => {
    await testDb.db.insert(archiveSettings).values({});
    const [row] = await testDb.db.select().from(archiveSettings);
    expect(row?.enabled).toBe(false);
    expect(row?.minBytes).toBe(1_000_000);
    expect(await pgError(testDb.db.insert(archiveSettings).values({ id: 2 }))).toEqual({
      code: PG.checkViolation,
      constraint: "archive_settings_singleton_ck",
    });
    expect(await pgError(testDb.db.update(archiveSettings).set({ runHourUtc: 24 }))).toEqual({
      code: PG.checkViolation,
      constraint: "archive_settings_ranges_ck",
    });
  });

  it("allow one running run at a time", async () => {
    await testDb.db.insert(archiveRuns).values({ mode: "live", trigger: "manual" });
    expect(
      await pgError(testDb.db.insert(archiveRuns).values({ mode: "live", trigger: "schedule" })),
    ).toEqual({ code: PG.uniqueViolation, constraint: "archive_runs_running_uq" });
    await testDb.db.update(archiveRuns).set({ status: "finished" });
  });
});

describe("selectArchiveUsage", () => {
  async function setup() {
    const user = await insertUser(testDb.db);
    const workspace = await insertWorkspace(testDb.db, user.id);
    const channel = await insertChannel(testDb.db, { workspaceId: workspace.id });
    return { user, workspace, channel };
  }

  async function renderedItem(workspaceId: string, storageKey = `test/${randomUUID()}`) {
    const { item, version } = await insertContentItem(testDb.db, { workspaceId });
    const [render] = await testDb.db
      .insert(assets)
      .values(
        assetValues({
          workspaceId,
          itemId: item.id,
          kind: "render",
          status: "ready",
          storageKey,
          mime: "video/mp4",
          filename: "reel.mp4",
          bytes: 5_000_000,
        }),
      )
      .returning();
    if (render === undefined) throw new Error("render was not inserted");
    await testDb.db
      .update(contentVersions)
      .set({ renderAssetId: render.id })
      .where(eq(contentVersions.id, version.id));
    return { item, version, render };
  }

  it("counts the posts that use an asset by their status", async () => {
    const { workspace, channel } = await setup();
    const published = await renderedItem(workspace.id);
    const publishedAt = new Date(Date.now() - 40 * DAY);
    await insertPost(testDb.db, {
      itemId: published.item.id,
      channelId: channel.id,
      versionId: published.version.id,
      status: "published",
      publishedAt,
      // Published after failed attempts: still one published post.
      attempts: 3,
    });
    const failed = await renderedItem(workspace.id);
    await insertPost(testDb.db, {
      itemId: failed.item.id,
      channelId: channel.id,
      versionId: failed.version.id,
      status: "failed",
      scheduledAt: new Date(Date.now() - 40 * DAY),
    });
    const waiting = await renderedItem(workspace.id);
    await insertPost(testDb.db, { itemId: waiting.item.id, channelId: channel.id });

    const rows = await selectArchiveUsage(testDb.db, { workspaceIds: [workspace.id] });
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(published.render.id)).toMatchObject({
      used: 1,
      published: 1,
      kept: 0,
      open: 0,
      itemHasOpenPost: false,
    });
    expect(byId.get(published.render.id)?.lastPublishedAt?.getTime()).toBe(publishedAt.getTime());
    expect(byId.get(failed.render.id)).toMatchObject({ used: 1, published: 0, kept: 1 });
    // A planned post has no version yet, so it uses nothing, but it holds its item's media.
    expect(byId.get(waiting.render.id)).toMatchObject({ used: 0, itemHasOpenPost: true });
  });

  it("lists every asset sharing a ready object, and filters by workspace", async () => {
    const { workspace, channel } = await setup();
    const key = `test/shared-${randomUUID()}`;
    const first = await renderedItem(workspace.id, key);
    await insertPost(testDb.db, {
      itemId: first.item.id,
      channelId: channel.id,
      versionId: first.version.id,
      status: "published",
      publishedAt: new Date(Date.now() - 40 * DAY),
    });
    const [studio] = await testDb.db
      .insert(assets)
      .values(
        assetValues({
          workspaceId: workspace.id,
          kind: "studio",
          status: "ready",
          storageKey: key,
          mime: "video/mp4",
        }),
      )
      .returning();
    const rows = await selectArchiveUsage(testDb.db, { workspaceIds: [workspace.id] });
    const group = rows.filter((row) => row.storageKey === key);
    expect(group.map((row) => row.id).sort()).toEqual([first.render.id, studio?.id].sort());

    const other = await setup();
    expect(await selectArchiveUsage(testDb.db, { workspaceIds: [other.workspace.id] })).toEqual([]);
    expect(
      (await selectArchiveUsage(testDb.db, { assetIds: [first.render.id] })).map((row) => row.id),
    ).toContain(studio?.id);
  });
});
