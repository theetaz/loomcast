import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type NewSkillDraftRow,
  type NewStudioRunRow,
  skillDrafts,
  studioArtifacts,
  studioProjects,
  studioRuns,
  workspaces,
} from "../src/schema";
import { createTestDb, type TestDb } from "../src/testing";
import {
  insertJob,
  insertSkill,
  insertStudioProject,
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

async function insertRun(studioProjectId: string, values: Partial<NewStudioRunRow> = {}) {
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

async function insertDraft(values: Partial<NewSkillDraftRow> = {}) {
  const [row] = await testDb.db
    .insert(skillDrafts)
    .values({ workspaceId, name: `draft-${crypto.randomUUID()}`, createdByUser: userId, ...values })
    .returning();
  if (row === undefined) throw new Error("draft was not inserted");
  return row;
}

describe("job priority", () => {
  it("defaults to interactive, holds between 0 and 100, and has no not_before", async () => {
    const job = await insertJob(testDb.db, { workspaceId, createdBy: userId });
    expect(job).toMatchObject({ priority: 0, notBefore: null });
    const batch = await insertJob(testDb.db, {
      workspaceId,
      createdBy: userId,
      type: "studio.review",
      priority: 10,
      notBefore: new Date(Date.now() + 60_000),
    });
    expect(batch).toMatchObject({ type: "studio.review", priority: 10 });
    expect(
      await pgError(insertJob(testDb.db, { workspaceId, createdBy: userId, priority: 101 })),
    ).toEqual({ code: PG.checkViolation, constraint: "jobs_priority_ck" });
    await insertJob(testDb.db, { workspaceId, createdBy: userId, type: "studio.run_skill" });
  });
});

describe("studio run kinds", () => {
  it("default to a first-attempt tool run without lineage", async () => {
    const project = await insertStudioProject(testDb.db, workspaceId, userId);
    const run = await insertRun(project.id);
    expect(run).toMatchObject({
      kind: "tool",
      skill: null,
      attempt: 1,
      parentRunId: null,
      retryOf: null,
      clientRequestId: null,
      skillDraftId: null,
    });
    expect(await pgError(insertRun(project.id, { attempt: 0 }))).toEqual({
      code: PG.checkViolation,
      constraint: "studio_runs_attempt_ck",
    });
  });

  it("name a skill exactly on skill runs", async () => {
    const project = await insertStudioProject(testDb.db, workspaceId, userId);
    await insertRun(project.id, {
      kind: "skill",
      tool: "studio.run_skill",
      skill: { name: "build-ladder", version: 7 },
    });
    for (const values of [
      { kind: "skill" as const, tool: "studio.run_skill" },
      { kind: "tool" as const, skill: { name: "build-ladder", version: null } },
    ]) {
      expect(await pgError(insertRun(project.id, values))).toEqual({
        code: PG.checkViolation,
        constraint: "studio_runs_skill_ck",
      });
    }
  });

  it("keep one run per client request id in a project", async () => {
    const project = await insertStudioProject(testDb.db, workspaceId, userId);
    const other = await insertStudioProject(testDb.db, workspaceId, userId);
    const clientRequestId = crypto.randomUUID();
    await insertRun(project.id, { clientRequestId });
    expect(await pgError(insertRun(project.id, { clientRequestId }))).toEqual({
      code: PG.uniqueViolation,
      constraint: "studio_runs_studio_project_id_client_request_id_uq",
    });
    await insertRun(other.id, { clientRequestId });
    await insertRun(project.id);
    await insertRun(project.id);
  });

  it("keep a review and a rerun when the run they follow is deleted", async () => {
    const project = await insertStudioProject(testDb.db, workspaceId, userId);
    const analysis = await insertRun(project.id, { status: "succeeded" });
    const review = await insertRun(project.id, {
      kind: "review",
      tool: "studio.review",
      parentRunId: analysis.id,
    });
    const rerun = await insertRun(project.id, { retryOf: analysis.id, attempt: 2 });
    await testDb.db.delete(studioRuns).where(eq(studioRuns.id, analysis.id));
    const rows = await testDb.db
      .select()
      .from(studioRuns)
      .where(eq(studioRuns.studioProjectId, project.id));
    expect(rows.find((row) => row.id === review.id)).toMatchObject({ parentRunId: null });
    expect(rows.find((row) => row.id === rerun.id)).toMatchObject({ retryOf: null, attempt: 2 });
  });

  it("let a person write a text artifact", async () => {
    const project = await insertStudioProject(testDb.db, workspaceId, userId);
    const [artifact] = await testDb.db
      .insert(studioArtifacts)
      .values({
        studioProjectId: project.id,
        workspaceId,
        kind: "document",
        role: "script.draft",
        title: "Script v2",
        text: "01  If you dig a hole sideways, you have a cave.",
        origin: "user",
        createdByUser: userId,
      })
      .returning();
    expect(artifact).toMatchObject({ origin: "user", runId: null });
  });
});

describe("skill drafts", () => {
  it("start drafting with no files and keep who made them", async () => {
    const draft = await insertDraft({ name: "unfolded-hole-ladder-style" });
    expect(draft).toMatchObject({
      kind: "skill",
      files: [],
      status: "drafting",
      sourceArtifactIds: [],
      instruction: null,
      runId: null,
      publishedVersionId: null,
      createdByUser: userId,
    });
  });

  it("hold one live draft per name, ignoring case, in a workspace", async () => {
    const otherWorkspace = (await insertWorkspace(testDb.db, userId)).id;
    await insertDraft({ name: "unfolded-gears-style", status: "ready" });
    expect(await pgError(insertDraft({ name: "unfolded-gears-style" }))).toEqual({
      code: PG.uniqueViolation,
      constraint: "skill_drafts_workspace_id_name_uq",
    });
    // Published and discarded drafts free the name; another workspace has its own names.
    await insertDraft({ name: "unfolded-gears-style", status: "published" });
    await insertDraft({ name: "unfolded-gears-style", status: "discarded" });
    await insertDraft({ name: "unfolded-gears-style", workspaceId: otherWorkspace });
    // The name rule is the skill name rule, so a differently cased name never reaches the index.
    expect(await pgError(insertDraft({ name: "Unfolded-Gears-Style" }))).toEqual({
      code: PG.checkViolation,
      constraint: "skill_drafts_name_ck",
    });
  });

  it("bound the instruction, the artifacts it learns from and the version it forks", async () => {
    const tooMany = Array.from({ length: 21 }, () => crypto.randomUUID());
    for (const [values, constraint] of [
      [{ instruction: "" }, "skill_drafts_instruction_ck"],
      [{ instruction: "x".repeat(2_001) }, "skill_drafts_instruction_ck"],
      [{ sourceArtifactIds: tooMany }, "skill_drafts_source_artifacts_ck"],
      [{ basedOnVersion: 0 }, "skill_drafts_based_on_ck"],
    ] as const) {
      expect(await pgError(insertDraft(values))).toEqual({
        code: PG.checkViolation,
        constraint,
      });
    }
    const { skill, version } = await insertSkill(testDb.db, `fork-${Date.now()}`);
    const fork = await insertDraft({
      basedOnSkillId: skill.id,
      basedOnVersion: 1,
      publishedVersionId: version.id,
      status: "published",
      sourceArtifactIds: tooMany.slice(0, 20),
    });
    expect(fork.sourceArtifactIds).toHaveLength(20);
  });

  it("link an author run both ways and outlive their project", async () => {
    const project = await insertStudioProject(testDb.db, workspaceId, userId);
    const draft = await insertDraft({ studioProjectId: project.id });
    const run = await insertRun(project.id, {
      kind: "skill",
      tool: "studio.run_skill",
      skill: { name: "skill-author", version: 1 },
      skillDraftId: draft.id,
    });
    await testDb.db.update(skillDrafts).set({ runId: run.id }).where(eq(skillDrafts.id, draft.id));
    await testDb.db.delete(studioProjects).where(eq(studioProjects.id, project.id));
    const [kept] = await testDb.db.select().from(skillDrafts).where(eq(skillDrafts.id, draft.id));
    expect(kept).toMatchObject({ studioProjectId: null, runId: null });
  });

  it("go with their workspace", async () => {
    const owner = (await insertWorkspace(testDb.db, userId)).id;
    const draft = await insertDraft({ workspaceId: owner });
    await testDb.db.delete(workspaces).where(eq(workspaces.id, owner));
    expect(await testDb.db.select().from(skillDrafts).where(eq(skillDrafts.id, draft.id))).toEqual(
      [],
    );
  });
});
