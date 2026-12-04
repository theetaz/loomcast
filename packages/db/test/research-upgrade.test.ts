import { rmSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate";
import { assets } from "../src/schema";
import { createTestDb, type TestDb } from "../src/testing";
import { insertJob, insertUser, insertWorkspace, randomHash } from "./fixtures";
import { migrateFolder, migrationsUpTo } from "./upgrade";

/** The last migration of the release before Research (phase 2 of Studio). */
const PREVIOUS_RELEASE = "0027_share_asset_storage_keys";

async function enumValues(testDb: TestDb, type: string): Promise<string[]> {
  const result = await testDb.db.execute<{ label: string }>(
    sql`select enumlabel as label from pg_enum join pg_type on pg_type.oid = pg_enum.enumtypid
        where typname = ${type} order by enumsortorder`,
  );
  return result.rows.map((row) => row.label);
}

describe("the research migrations on a database of the previous release", () => {
  let testDb: TestDb;
  let folder: string;

  beforeAll(async () => {
    testDb = await createTestDb({ empty: true });
    folder = migrationsUpTo(PREVIOUS_RELEASE);
    await migrateFolder(testDb.url, folder);
  });

  afterAll(async () => {
    await testDb.drop();
    rmSync(folder, { recursive: true, force: true });
  });

  it("add the research job type and the frame asset kind, usable once committed", async () => {
    const db = testDb.db;
    const user = await insertUser(db);
    const workspace = await insertWorkspace(db, user.id);

    await migrate(testDb.url);
    await migrate(testDb.url);

    expect(await enumValues(testDb, "job_type")).toEqual(
      expect.arrayContaining(["tool.run", "studio.run_skill", "research.run"]),
    );
    expect((await enumValues(testDb, "asset_kind")).at(-1)).toBe("research_frame");
    await insertJob(db, { workspaceId: workspace.id, createdBy: user.id, type: "research.run" });
    await db.insert(assets).values({
      workspaceId: workspace.id,
      kind: "research_frame",
      status: "pending",
      bucket: "loomcast",
      storageKey: `projects/${workspace.id}/media/research_frame/${randomHash()}.webp`,
      filename: "cover.webp",
      mime: "image/webp",
      bytes: 18_000,
      sha256: randomHash(),
    });
  });
});
