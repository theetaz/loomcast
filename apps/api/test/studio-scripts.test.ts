import { randomUUID } from "node:crypto";
import {
  ProgressReportSchema,
  type StudioArtifact,
  type StudioProjectDetail,
} from "@loomcast/contracts";
import { apiTokens, jobs, studioRuns } from "@loomcast/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { progressServiceFor } from "../src/modules/progress";
import type { StudioActor } from "../src/modules/studio";
import {
  call,
  createPipelineHarness,
  createProject,
  insertItem,
  insertWorkspace,
  json,
  type PipelineHarness,
  studioOf,
} from "./studio-support";

let h: PipelineHarness;
let workspaceId: string;

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h?.close();
});

function writeScript(projectId: string, text: string, extra: Record<string, unknown> = {}) {
  return call(h, "POST", `/api/studio/projects/${projectId}/artifacts/text`, {
    role: "script.draft",
    title: "Script",
    text,
    ...extra,
  });
}

/** A job token of a job of `type`, as the bridge mints one for a session. */
async function jobActor(type: "producer.chat" | "studio.run_skill"): Promise<StudioActor> {
  const [job] = await h.db
    .insert(jobs)
    .values({ type, workspaceId, payload: {}, createdBy: h.userId })
    .returning();
  const [token] = await h.db
    .insert(apiTokens)
    .values({
      userId: h.userId,
      kind: "job",
      name: "job token",
      tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "0"),
      prefix: randomUUID().slice(0, 8),
      scopes: ["mcp:read", "mcp:write"],
      workspaceId,
      jobId: job?.id,
    })
    .returning();
  if (job === undefined || token === undefined) throw new Error("token was not inserted");
  return { kind: "token", tokenId: token.id, userId: h.userId, jobId: job.id };
}

async function detail(projectId: string) {
  return json<StudioProjectDetail>(await call(h, "GET", `/api/studio/projects/${projectId}`));
}

describe("script versions", () => {
  it("count up per role across the project, whoever writes them", async () => {
    const project = await createProject(h, workspaceId);
    const first = await json<StudioArtifact>(await writeScript(project.id, "01  If you dig…"));
    expect(first).toMatchObject({
      role: "script.draft",
      kind: "document",
      origin: "user",
      position: 0,
      runId: null,
      hasText: true,
    });
    const second = await json<StudioArtifact>(
      await writeScript(project.id, "01  Do you know…", { basedOn: first.id }),
    );
    expect(second.position).toBe(1);
    // A skill run's script is the next version too.
    const session = await jobActor("studio.run_skill");
    const [run] = await h.db
      .insert(studioRuns)
      .values({
        studioProjectId: project.id,
        workspaceId,
        kind: "skill",
        skill: { name: "build-ladder", version: 1 },
        tool: "studio.run_skill",
        executor: "agent",
        requestedVia: "ui",
        jobId: session.kind === "token" ? (session.jobId ?? null) : null,
      })
      .returning();
    const added = await studioOf(h).artifacts.add(
      {
        studioProjectId: project.id,
        runId: run?.id,
        kind: "document",
        role: "script.draft",
        title: "Script v3",
        text: "01  Do you know how a hole becomes a tunnel?",
      },
      session,
    );
    expect(added.artifact).toMatchObject({ position: 2, origin: "run", runId: run?.id });
    // Notes are not versions.
    const note = await json<StudioArtifact>(
      await writeScript(project.id, "Hooks to try", { role: "notes.hooks" }),
    );
    expect(note.position).toBe(0);
  });

  it("refuses a basedOn of another project and a text over the limit", async () => {
    const project = await createProject(h, workspaceId);
    const other = await createProject(h, workspaceId);
    const foreign = await json<StudioArtifact>(await writeScript(other.id, "elsewhere"));
    expect((await writeScript(project.id, "x", { basedOn: foreign.id })).status).toBe(400);
    expect((await writeScript(project.id, "é".repeat(300 * 1024))).status).toBe(400);
  });

  it("let a Chat session add script versions and notes only, never to a run", async () => {
    const project = await createProject(h, workspaceId);
    const studio = studioOf(h);
    const chat = await jobActor("producer.chat");
    const script = await studio.scripts.createText(
      project.id,
      { role: "script.draft", title: "Script v1", text: "01  Do you know…" },
      chat,
    );
    expect(script).toMatchObject({ origin: "agent", position: 0 });
    await studio.scripts.createText(
      project.id,
      { role: "notes.hooks", title: "Hooks", text: "A question" },
      chat,
    );
    await expect(
      studio.scripts.createText(
        project.id,
        { role: "analysis.workflow", title: "Workflow", text: "steps" },
        chat,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      studio.scripts.createText(
        project.id,
        { role: "script.final", title: "Final", text: "done" },
        chat,
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe("a final script", () => {
  it("is a pinned copy, the only pinned final, and sets the script stage done", async () => {
    const project = await createProject(h, workspaceId);
    const v1 = await json<StudioArtifact>(await writeScript(project.id, "v1"));
    const v2 = await json<StudioArtifact>(await writeScript(project.id, "v2"));
    const final = await call(h, "POST", `/api/studio/artifacts/${v1.id}/final`);
    expect(final.status).toBe(201);
    const first = await json<StudioArtifact>(final);
    expect(first).toMatchObject({ role: "script.final", pinned: true, position: 0 });
    const second = await json<StudioArtifact>(
      await call(h, "POST", `/api/studio/artifacts/${v2.id}/final`),
    );
    expect(second).toMatchObject({ role: "script.final", pinned: true, position: 1 });
    const read = await detail(project.id);
    const finals = read.artifacts.filter((artifact) => artifact.role === "script.final");
    expect(finals.filter((artifact) => artifact.pinned).map((artifact) => artifact.id)).toEqual([
      second.id,
    ]);
    expect(read.artifacts.find((artifact) => artifact.id === v1.id)).toMatchObject({
      role: "script.draft",
    });
    expect(read.project.pipeline.find((stage) => stage.key === "script")).toMatchObject({
      status: "done",
      statusSource: "manual",
    });
    // Only a script version can be marked final.
    expect((await call(h, "POST", `/api/studio/artifacts/${second.id}/final`)).status).toBe(400);
  });

  it("leaves a reported script stage as it is", async () => {
    const { itemId } = await insertItem(h, { workspaceId, title: "Tunnels" });
    const [result] = await progressServiceFor(h.deps).report(workspaceId, [
      ProgressReportSchema.parse({
        itemId,
        source: "content-machine",
        path: "brands/unfolded/content/tunnel-final",
        steps: [{ key: "script", status: "active" }],
        revision: 1,
        reportedAt: new Date().toISOString(),
      }),
    ]);
    expect(result?.outcome).toBe("stored");
    const project = await createProject(h, workspaceId, { itemId });
    const v1 = await json<StudioArtifact>(await writeScript(project.id, "v1"));
    expect((await call(h, "POST", `/api/studio/artifacts/${v1.id}/final`)).status).toBe(201);
    const read = await detail(project.id);
    expect(read.project.pipeline.find((stage) => stage.key === "script")).toMatchObject({
      status: "active",
      statusSource: "reported",
    });
  });
});
