import { rmSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate";
import { assets } from "../src/schema";
import { createTestDb, type TestDb } from "../src/testing";
import { assetValues, insertUser, insertWorkspace, PG, pgError } from "./fixtures";
import { migrateFolder, migrationsUpTo } from "./upgrade";

/** The last migration before assets could share a stored object. */
const PREVIOUS = "0026_add_run_kinds_and_skill_drafts";

describe("the shared storage key migration on a database of the previous release", () => {
  let testDb: TestDb;
  let folder: string;

  beforeAll(async () => {
    testDb = await createTestDb({ empty: true });
    folder = migrationsUpTo(PREVIOUS);
    await migrateFolder(testDb.url, folder);
  });

  afterAll(async () => {
    await testDb.drop();
    rmSync(folder, { recursive: true, force: true });
  });

  it("keeps the assets and lets a second one point at the same object", async () => {
    const user = await insertUser(testDb.db);
    const workspace = await insertWorkspace(testDb.db, user.id);
    const storageKey = `test/shared-${Date.now()}`;
    await testDb.db.insert(assets).values(assetValues({ workspaceId: workspace.id, storageKey }));
    expect(
      await pgError(
        testDb.db
          .insert(assets)
          .values(assetValues({ workspaceId: workspace.id, storageKey, kind: "media" })),
      ),
    ).toEqual({ code: PG.uniqueViolation, constraint: "assets_storage_key_uq" });

    await migrate(testDb.url);

    await testDb.db
      .insert(assets)
      .values(assetValues({ workspaceId: workspace.id, storageKey, kind: "media" }));
    expect(
      await testDb.db.select().from(assets).where(eq(assets.storageKey, storageKey)),
    ).toHaveLength(2);
    const indexes = await testDb.db.execute<{ indexname: string }>(
      sql`select indexname from pg_indexes where tablename = 'assets' and indexname like '%storage_key%'`,
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(["assets_storage_key_idx"]);
  });
});
