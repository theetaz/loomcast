import { emptyStudioPipeline } from "@loomcast/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  type NewStudioProjectRow,
  studioArtifacts,
  studioComments,
  studioNotes,
  studioProjectItems,
  studioProjects,
  studioReviews,
  studioRuns,
  studioSources,
} from "../src/schema";
import { createTestDb, type TestDb } from "../src/testing";
import {
  assetValues,
  insertContentItem,
  insertJob,
  insertUser,
  insertWorkspace,
  PG,
  pgError,
} from "./fixtures";

let testDb: TestDb;
let userId: string;
let workspaceId: string;

beforeAll(async () => {
  testDb = await createTestDb();
  userId = (await insertUser(testDb.db)).id;
  workspaceId = (await insertWorkspace(testDb.db, userId)).id;
});

afterAll(async () => {
  await testDb.drop();
});

async function insertProject(values: Partial<NewStudioProjectRow> = {}) {
  const [row] = await testDb.db
    .insert(studioProjects)
    .values({
      workspaceId,
      title: "How a hole becomes a tunnel",
      pipeline: emptyStudioPipeline(),
      createdVia: "ui",
      createdBy: userId,
      ...values,
    })
    .returning();
  if (row === undefined) throw new Error("project was not inserted");
  return row;
}

async function insertLinkSource(studioProjectId: string, url: string) {
  const [row] = await testDb.db
    .insert(studioSources)
    .values({ studioProjectId, workspaceId, kind: "link", url, platform: "instagram", title: url })
    .returning();
  if (row === undefined) throw new Error("source was not inserted");
  return row;
}

async function insertRun(studioProjectId: string, values: Partial<typeof studioRuns.$inferInsert>) {
  const [row] = await testDb.db
    .insert(studioRuns)
    .values({
      studioProjectId,
      workspaceId,
      tool: "cm.analyze",
      executor: "agent",
      requestedVia: "ui",
      ...values,
    })
    .returning();
  if (row === undefined) throw new Error("run was not inserted");
  return row;
}

describe("studio tables", () => {
  it("store a project with its defaults and keep one per local path in a workspace", async () => {
    const project = await insertProject({ localPath: "brands/unfolded/content/tunnel" });
    expect(project).toMatchObject({ status: "active", brief: null, archivedAt: null });
    expect(project.pipeline).toHaveLength(10);
    expect(await pgError(insertProject({ localPath: "brands/unfolded/content/tunnel" }))).toEqual({
      code: PG.uniqueViolation,
      constraint: "studio_projects_workspace_id_local_path_uq",
    });
    // Projects without a local path never collide.
    await insertProject();
    await insertProject();
  });

  it("set archived_at exactly when a project is archived", async () => {
    expect(await pgError(insertProject({ status: "archived" }))).toEqual({
      code: PG.checkViolation,
      constraint: "studio_projects_archived_ck",
    });
    expect(await pgError(insertProject({ archivedAt: new Date() }))).toEqual({
      code: PG.checkViolation,
      constraint: "studio_projects_archived_ck",
    });
    await insertProject({ status: "archived", archivedAt: new Date() });
    expect(await pgError(insertProject({ title: "" }))).toEqual({
      code: PG.checkViolation,
      constraint: "studio_projects_title_ck",
    });
  });

  it("link an item to one project at most", async () => {
    const first = await insertProject();
    const second = await insertProject();
    const { item } = await insertContentItem(testDb.db, { workspaceId });
    await testDb.db
      .insert(studioProjectItems)
      .values({ studioProjectId: first.id, itemId: item.id });
    expect(
      await pgError(
        testDb.db
          .insert(studioProjectItems)
          .values({ studioProjectId: second.id, itemId: item.id }),
      ),
    ).toEqual({ code: PG.uniqueViolation, constraint: "studio_project_items_item_id_uq" });
  });

  it("set exactly the column of a source's kind, and each link once per project", async () => {
    const project = await insertProject();
    const url = "https://www.instagram.com/reel/DAbc123/";
    await insertLinkSource(project.id, url);
    expect(await pgError(insertLinkSource(project.id, url))).toEqual({
      code: PG.uniqueViolation,
      constraint: "studio_sources_studio_project_id_url_uq",
    });
    const [asset] = await testDb.db
      .insert(assets)
      .values(assetValues({ workspaceId, kind: "reference_media" }))
      .returning();
    const base = { studioProjectId: project.id, workspaceId, title: "clip.mp4" };
    for (const values of [
      { ...base, kind: "link" as const },
      { ...base, kind: "upload" as const },
      { ...base, kind: "upload" as const, assetId: asset?.id, url: "https://x.com/a/status/1" },
      { ...base, kind: "library_item" as const, assetId: asset?.id },
    ]) {
      expect(await pgError(testDb.db.insert(studioSources).values(values))).toEqual({
        code: PG.checkViolation,
        constraint: "studio_sources_kind_ck",
      });
    }
    await testDb.db.insert(studioSources).values({ ...base, kind: "upload", assetId: asset?.id });
  });

  it("keep runs without their deleted source, one run per job, and known stages only", async () => {
    const project = await insertProject();
    const source = await insertLinkSource(project.id, "https://youtu.be/abcdEFGHijk");
    const job = await insertJob(testDb.db, { workspaceId, createdBy: userId });
    const run = await insertRun(project.id, {
      sourceId: source.id,
      jobId: job.id,
      stage: "research",
    });
    expect(run).toMatchObject({ status: "queued", args: {}, data: {}, progress: null });
    expect(await pgError(insertRun(project.id, { jobId: job.id }))).toEqual({
      code: PG.uniqueViolation,
      constraint: "studio_runs_job_id_uq",
    });
    expect(await pgError(insertRun(project.id, { stage: "editing" }))).toEqual({
      code: PG.checkViolation,
      constraint: "studio_runs_stage_ck",
    });

    await testDb.db.delete(studioSources).where(eq(studioSources.id, source.id));
    const [kept] = await testDb.db.select().from(studioRuns).where(eq(studioRuns.id, run.id));
    expect(kept?.sourceId).toBeNull();
  });

  it("hold an artifact's text or its asset, never both, and each role position once per run", async () => {
    const project = await insertProject();
    const run = await insertRun(project.id, {});
    const base = {
      studioProjectId: project.id,
      workspaceId,
      runId: run.id,
      kind: "document" as const,
      role: "analysis.workflow",
      title: "Remake workflow",
      origin: "run" as const,
    };
    await testDb.db.insert(studioArtifacts).values({ ...base, text: "# Workflow" });
    expect(
      await pgError(testDb.db.insert(studioArtifacts).values({ ...base, text: "# Again" })),
    ).toEqual({ code: PG.uniqueViolation, constraint: "studio_artifacts_run_id_role_position_uq" });
    expect(
      await pgError(testDb.db.insert(studioArtifacts).values({ ...base, role: "analysis.video" })),
    ).toEqual({ code: PG.checkViolation, constraint: "studio_artifacts_content_ck" });
    const [asset] = await testDb.db
      .insert(assets)
      .values(assetValues({ workspaceId, kind: "studio", mime: "image/jpeg" }))
      .returning();
    expect(
      await pgError(
        testDb.db
          .insert(studioArtifacts)
          .values({ ...base, role: "analysis.video", text: "x", assetId: asset?.id }),
      ),
    ).toEqual({ code: PG.checkViolation, constraint: "studio_artifacts_content_ck" });
    await testDb.db
      .insert(studioArtifacts)
      .values({ ...base, kind: "image", role: "analysis.storyboard", assetId: asset?.id });
    // Uploads have no run, so they never collide on role and position.
    const upload = { ...base, runId: null, role: "upload", origin: "upload" as const };
    await testDb.db.insert(studioArtifacts).values({ ...upload, text: "one" });
    await testDb.db.insert(studioArtifacts).values({ ...upload, text: "two" });
  });

  it("aim a comment at the project without an id and at anything else with one", async () => {
    const project = await insertProject();
    const base = {
      studioProjectId: project.id,
      body: "The hook is the question.",
      authorUser: userId,
    };
    await testDb.db.insert(studioComments).values({ ...base, targetType: "project" });
    await testDb.db
      .insert(studioComments)
      .values({ ...base, targetType: "stage", targetId: "research" });
    for (const values of [
      { ...base, targetType: "project" as const, targetId: "research" },
      { ...base, targetType: "run" as const },
    ]) {
      expect(await pgError(testDb.db.insert(studioComments).values(values))).toEqual({
        code: PG.checkViolation,
        constraint: "studio_comments_target_ck",
      });
    }
  });

  it("keep one open review per stage, each round once, and a note on every request for changes", async () => {
    const project = await insertProject();
    const base = {
      studioProjectId: project.id,
      stage: "script",
      summary: "Script v3",
      requestedByUser: userId,
    };
    await testDb.db.insert(studioReviews).values({ ...base, round: 1 });
    expect(await pgError(testDb.db.insert(studioReviews).values({ ...base, round: 2 }))).toEqual({
      code: PG.uniqueViolation,
      constraint: "studio_reviews_studio_project_id_stage_open_uq",
    });
    const decided = { state: "approved" as const, decidedAt: new Date(), decidedBy: userId };
    expect(
      await pgError(testDb.db.insert(studioReviews).values({ ...base, ...decided, round: 1 })),
    ).toEqual({
      code: PG.uniqueViolation,
      constraint: "studio_reviews_studio_project_id_stage_round_uq",
    });
    for (const [values, constraint] of [
      [{ ...base, round: 3, stage: "editing" }, "studio_reviews_stage_ck"],
      [{ ...base, round: 0, ...decided }, "studio_reviews_round_ck"],
      [{ ...base, round: 4, state: "approved" as const }, "studio_reviews_decided_ck"],
      [
        { ...base, round: 5, ...decided, state: "changes_requested" as const },
        "studio_reviews_note_ck",
      ],
      [{ ...base, round: 6, ...decided, summary: "" }, "studio_reviews_summary_ck"],
    ] as const) {
      expect(await pgError(testDb.db.insert(studioReviews).values(values)), constraint).toEqual({
        code: PG.checkViolation,
        constraint,
      });
    }
    await testDb.db.insert(studioReviews).values({
      ...base,
      round: 2,
      ...decided,
      state: "changes_requested",
      decisionNote: "Shorter hook",
    });
  });

  it("delete everything of a project with it", async () => {
    const project = await insertProject();
    const source = await insertLinkSource(project.id, "https://x.com/someone/status/1");
    const run = await insertRun(project.id, { sourceId: source.id });
    await testDb.db.insert(studioArtifacts).values({
      studioProjectId: project.id,
      workspaceId,
      runId: run.id,
      kind: "document",
      role: "decode.transcript",
      title: "Transcript",
      text: "[0:00] Hello",
      origin: "run",
    });
    await testDb.db
      .insert(studioNotes)
      .values({ studioProjectId: project.id, bodyMd: "A note", authorUser: userId });
    await testDb.db
      .insert(studioComments)
      .values({ studioProjectId: project.id, targetType: "project", body: "A comment" });
    await testDb.db
      .insert(studioReviews)
      .values({ studioProjectId: project.id, stage: "script", round: 1, summary: "Script v3" });

    await testDb.db.delete(studioProjects).where(eq(studioProjects.id, project.id));
    for (const table of [
      studioSources,
      studioRuns,
      studioArtifacts,
      studioNotes,
      studioComments,
      studioReviews,
    ]) {
      const rows = await testDb.db
        .select({ id: table.id })
        .from(table)
        .where(eq(table.studioProjectId, project.id));
      expect(rows).toEqual([]);
    }
  });
});
