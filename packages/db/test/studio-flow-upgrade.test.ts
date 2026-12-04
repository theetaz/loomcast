import { rmSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate";
import { jobs, studioArtifacts, studioRuns } from "../src/schema";
import { createTestDb, type TestDb } from "../src/testing";
import {
  insertJob,
  insertLegacyToolRun,
  insertStudioProject,
  insertUser,
  insertWorkspace,
} from "./fixtures";
import { migrateFolder, migrationsUpTo } from "./upgrade";

/** The last migration of the release before the studio flow (phase 1 of Studio). */
const PREVIOUS_RELEASE = "0024_add_tool_catalog_and_skill_meta";

async function enumValues(testDb: TestDb, type: string): Promise<string[]> {
  const result = await testDb.db.execute<{ label: string }>(
    sql`select enumlabel as label from pg_enum join pg_type on pg_type.oid = pg_enum.enumtypid
        where typname = ${type} order by enumsortorder`,
  );
  return result.rows.map((row) => row.label);
}

describe("the studio flow migrations on a database of the previous release", () => {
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

  it("keep runs and queued jobs, reading them as interactive first-attempt tool runs", async () => {
    const db = testDb.db;
    const user = await insertUser(db);
    const workspace = await insertWorkspace(db, user.id);
    const project = await insertStudioProject(db, workspace.id, user.id);
    const { jobId, runId } = await insertLegacyToolRun(db, {
      workspaceId: workspace.id,
      studioProjectId: project.id,
      createdBy: user.id,
    });

    await migrate(testDb.url);
    await migrate(testDb.url);

    const [run] = await db.select().from(studioRuns).where(eq(studioRuns.id, runId));
    expect(run).toMatchObject({
      kind: "tool",
      skill: null,
      attempt: 1,
      parentRunId: null,
      retryOf: null,
      clientRequestId: null,
      skillDraftId: null,
      jobId,
    });
    const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    expect(job).toMatchObject({ status: "queued", priority: 0, notBefore: null });

    // The new enum values are usable once the migrations committed.
    expect(await enumValues(testDb, "job_type")).toEqual(
      expect.arrayContaining(["tool.run", "studio.review", "studio.run_skill"]),
    );
    expect(await enumValues(testDb, "studio_artifact_origin")).toEqual([
      "run",
      "upload",
      "agent",
      "user",
    ]);
    expect(await enumValues(testDb, "studio_run_kind")).toEqual(["tool", "review", "skill"]);
    await insertJob(db, { workspaceId: workspace.id, createdBy: user.id, type: "studio.review" });
    await db.insert(studioArtifacts).values({
      studioProjectId: project.id,
      workspaceId: workspace.id,
      kind: "document",
      role: "script.draft",
      title: "Script v1",
      text: "01  If you dig a hole sideways, you have a cave.",
      origin: "user",
      createdByUser: user.id,
    });
    const indexes = await db.execute<{ indexname: string }>(
      sql`select indexname from pg_indexes where tablename = 'jobs' and indexname like 'jobs_queue%'`,
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(["jobs_queue_idx"]);
  });
});
