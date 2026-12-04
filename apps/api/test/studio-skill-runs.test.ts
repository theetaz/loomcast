import { randomUUID } from "node:crypto";
import type { StudioRun } from "@loomcast/contracts";
import { jobs, studioArtifacts, studioRuns } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  call,
  createPipelineHarness,
  createProject,
  insertWorkspace,
  json,
  type PipelineHarness,
  publishTestSkill,
  studioOf,
  studioUser,
} from "./studio-support";

let h: PipelineHarness;
let workspaceId: string;

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
  await publishTestSkill(h, "build-ladder", {
    produces: { type: "script", label: "Build Ladder script" },
    stages: ["script"],
  });
  await publishTestSkill(h, "explainer-reel", { produces: { type: "reel", label: "Reel" } });
});

afterAll(async () => {
  await h?.close();
});

async function insertText(studioProjectId: string, role: string, pinned = false) {
  const [row] = await h.db
    .insert(studioArtifacts)
    .values({
      studioProjectId,
      workspaceId,
      kind: "document",
      role,
      title: role,
      text: `# ${role}`,
      origin: "run",
      pinned,
    })
    .returning();
  if (row === undefined) throw new Error("artifact was not inserted");
  return row.id;
}

function skillRun(projectId: string, body: Record<string, unknown>) {
  return call(h, "POST", `/api/studio/projects/${projectId}/skill-runs`, {
    purpose: "stage",
    stage: "script",
    skill: { name: "build-ladder" },
    ...body,
  });
}

/** Cancels every skill run and waits until their jobs' hooks ended them. */
async function cancelAll() {
  const studio = studioOf(h);
  const active = await h.db.select().from(studioRuns).where(eq(studioRuns.kind, "skill"));
  for (const run of active) await studio.runs.cancel(run.id, studioUser(h));
  await vi.waitFor(async () => {
    const rows = await h.db.select().from(studioRuns).where(eq(studioRuns.kind, "skill"));
    expect(rows.filter((row) => row.status === "queued" || row.status === "running")).toEqual([]);
  });
}

describe("skill runs", () => {
  it("queues a text skill on the project's artifacts with the version it loads", async () => {
    const project = await createProject(h, workspaceId);
    const workflow = await insertText(project.id, "analysis.workflow");
    const response = await skillRun(project.id, {
      instruction: "Make the hook a question.",
      contextArtifactIds: [workflow],
    });
    expect(response.status).toBe(201);
    const run = await json<StudioRun>(response);
    expect(run).toMatchObject({
      kind: "skill",
      tool: "studio.run_skill",
      toolLabel: "build-ladder",
      skill: { name: "build-ladder", version: 1 },
      stage: "script",
      status: "queued",
    });
    const [job] = await h.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, run.jobId ?? ""));
    expect(job).toMatchObject({
      type: "studio.run_skill",
      priority: 0,
      payload: {
        workspaceId,
        studioProjectId: project.id,
        runId: run.id,
        purpose: "stage",
        stage: "script",
        skill: { name: "build-ladder", version: 1 },
        instruction: "Make the hook a question.",
        contextArtifactIds: [workflow],
      },
    });
    await cancelAll();
  });

  it("reads the pinned artifacts and the newest analysis by default", async () => {
    const project = await createProject(h, workspaceId);
    const pinned = await insertText(project.id, "notes.hooks", true);
    await insertText(project.id, "analysis.workflow");
    const newest = await insertText(project.id, "analysis.workflow");
    const transcript = await insertText(project.id, "decode.transcript");
    await insertText(project.id, "analysis.report");
    const run = await json<StudioRun>(await skillRun(project.id, {}));
    // Pinned first, then the newest artifact of each default role; the report is not read.
    expect(run.args.contextArtifactIds).toEqual([pinned, transcript, newest]);
    await cancelAll();
  });

  it("refuses skills that do not write text, unknown skills, other stages and others' artifacts", async () => {
    const project = await createProject(h, workspaceId);
    const other = await createProject(h, workspaceId);
    const foreign = await insertText(other.id, "analysis.workflow");
    for (const [body, status, code] of [
      [{ skill: { name: "explainer-reel" } }, 422, "unsupported_skill"],
      [{ skill: { name: "no-such-skill" } }, 422, "unsupported_skill"],
      [{ skill: { name: "build-ladder", version: 9 } }, 422, "unsupported_skill"],
      [{ stage: "voice" }, 422, "unsupported_skill"],
      [{ contextArtifactIds: [foreign] }, 400, "validation_failed"],
      [{ contextArtifactIds: [randomUUID()] }, 400, "validation_failed"],
    ] as const) {
      const response = await skillRun(project.id, body);
      expect(response.status, JSON.stringify(body)).toBe(status);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(code);
    }
  });

  it("runs at most three skill runs at a time in a workspace", async () => {
    for (let index = 0; index < 3; index += 1) {
      const project = await createProject(h, workspaceId);
      expect((await skillRun(project.id, { contextArtifactIds: [] })).status).toBe(201);
    }
    const fourth = await createProject(h, workspaceId);
    const response = await skillRun(fourth.id, { contextArtifactIds: [] });
    expect(response.status).toBe(409);
    // Another workspace has its own cap.
    const elsewhere = await createProject(h, await insertWorkspace(h));
    expect((await skillRun(elsewhere.id, { contextArtifactIds: [] })).status).toBe(201);
    await cancelAll();
    expect((await skillRun(fourth.id, { contextArtifactIds: [] })).status).toBe(201);
    await cancelAll();
  });
});
