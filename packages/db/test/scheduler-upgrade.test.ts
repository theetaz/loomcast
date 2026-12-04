import { rmSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate";
import { claimDueTasks, enqueueTask } from "../src/queries/scheduler";
import { contentItems, publishAttempts, seriesChannels } from "../src/schema";
import { createTestDb, type TestDb } from "../src/testing";
import {
  insertActiveChannel,
  insertLegacyContentItem,
  insertLegacySeries,
  insertLegacyUser,
  insertLegacyWorkspace,
  insertPost,
} from "./fixtures";
import { journal, migrateFolder, migrationsUpTo } from "./upgrade";

/** The last migration of the release before channels and the scheduler. */
const PREVIOUS_RELEASE = "0007_add_assets_and_skills";

const NEW_TABLES = [
  "channels",
  "publish_attempts",
  "scheduled_posts",
  "scheduled_tasks",
  "series_channels",
];
const newTables = sql.join(
  NEW_TABLES.map((name) => sql`${name}`),
  sql`, `,
);

describe("scheduler migrations on a database of the previous release", () => {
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

  it("apply in one batch, keep existing rows and take scheduler rows", async () => {
    const db = testDb.db;
    // Pipeline rows as the previous release stores them, under the old names (`projects`,
    // `project_id`); these tables are otherwise unchanged since.
    const user = await insertLegacyUser(db, { role: "owner" });
    const project = await insertLegacyWorkspace(db, user.id);
    const created = await insertLegacySeries(db, project.id, {
      createdBy: user.id,
      slug: "upgraded",
    });
    const { item, version } = await insertLegacyContentItem(db, {
      projectId: project.id,
      seriesId: created.id,
      createdBy: user.id,
      targetAt: new Date(Date.UTC(2026, 11, 1, 9)),
    });
    const before = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables
          where table_schema = 'public' and table_name in (${newTables})`,
    );
    expect(before.rows).toEqual([]);

    await migrate(testDb.url);
    await migrate(testDb.url);

    const applied = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(applied.rows[0]?.count).toBe(journal.entries.length);
    const after = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables
          where table_schema = 'public' and table_name in (${newTables})
          order by table_name`,
    );
    expect(after.rows.map((row) => row.table_name)).toEqual(NEW_TABLES);

    // Existing rows are untouched.
    const [kept] = await db.select().from(contentItems).where(eq(contentItems.id, item.id));
    expect(kept).toMatchObject({
      seriesId: created.id,
      currentVersionId: version.id,
      targetAt: new Date(Date.UTC(2026, 11, 1, 9)),
    });

    // The upgraded database takes channels, links, posts, attempts and tasks.
    const workspaceId = project.id;
    const page = await insertActiveChannel(db, {
      workspaceId,
      platform: "facebook",
      createdBy: user.id,
    });
    const account = await insertActiveChannel(db, {
      workspaceId,
      platform: "instagram",
      parentChannelId: page.id,
    });
    await db.insert(seriesChannels).values([
      { workspaceId, seriesId: created.id, channelId: page.id },
      { workspaceId, seriesId: created.id, channelId: account.id, enabled: false },
    ]);
    const post = await insertPost(db, {
      itemId: item.id,
      channelId: page.id,
      seriesId: created.id,
      status: "queued",
      versionId: version.id,
    });
    await db
      .insert(publishAttempts)
      .values({ postId: post.id, attempt: 1, adapter: "facebook", dryRun: true });
    const runAt = new Date(Date.UTC(2026, 11, 1, 9));
    const { task } = await enqueueTask(db, {
      kind: "post.publish",
      payload: { postId: post.id },
      runAt,
      maxAttempts: 5,
      dedupeKey: `publish:${post.id}`,
    });
    const { claimed } = await claimDueTasks(db, {
      limit: 10,
      workerId: "upgrade",
      leaseMs: 60_000,
      now: runAt,
    });
    expect(claimed.map((row) => row.id)).toEqual([task.id]);
  });
});
