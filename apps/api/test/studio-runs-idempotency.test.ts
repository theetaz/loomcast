import { randomUUID } from "node:crypto";
import type { StudioRun } from "@loomcast/contracts";
import { jobs, studioRuns } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStudioService, type RunExecutor } from "../src/modules/studio";
import {
  call,
  createPipelineHarness,
  createProject,
  insertWorkspace,
  json,
  type PipelineHarness,
  studioUser,
} from "./studio-support";

let h: PipelineHarness;
let workspaceId: string;
let links = 0;

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h?.close();
});

const enqueued: string[] = [];
const executor: RunExecutor = {
  async enqueue(tx, run) {
    enqueued.push(run.id);
    const [job] = await tx
      .insert(jobs)
      .values({ type: "tool.run", workspaceId: run.workspaceId, payload: {}, createdBy: h.userId })
      .returning();
    return { jobId: job?.id ?? null };
  },
  async cancel() {},
};

const studio = () => createStudioService({ ...h.deps, runExecutor: executor });

async function projectWithSource() {
  links += 1;
  const project = await createProject(h, workspaceId, {
    source: { url: `https://www.instagram.com/reel/DAbcSame${links}/` },
  });
  const detail = await studio().projects.detail(project.id);
  const sourceId = detail?.sources[0]?.id;
  if (sourceId === undefined) throw new Error("the project has no source");
  return { projectId: project.id, sourceId };
}

describe("a repeated run request", () => {
  it("answers the first run for the same client request id, once per project", async () => {
    const { projectId, sourceId } = await projectWithSource();
    const clientRequestId = randomUUID();
    const body = { tool: "cm.analyze", sourceId, clientRequestId };
    const first = await call(h, "POST", `/api/studio/projects/${projectId}/runs`, body);
    expect(first.status).toBe(201);
    const created = await json<{ run: StudioRun; reused: boolean }>(first);
    expect(created.reused).toBe(false);
    const again = await call(h, "POST", `/api/studio/projects/${projectId}/runs`, {
      ...body,
      args: { noOcr: true },
    });
    expect(again.status).toBe(200);
    expect(await json<{ run: StudioRun; reused: boolean }>(again)).toMatchObject({
      run: { id: created.run.id },
      reused: true,
    });
    const rows = await h.db
      .select()
      .from(studioRuns)
      .where(eq(studioRuns.studioProjectId, projectId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.clientRequestId).toBe(clientRequestId);
  });

  it("reuses an active run of the same tool and args on the source, never a finished one", async () => {
    const { projectId, sourceId } = await projectWithSource();
    const s = studio();
    const actor = studioUser(h);
    const input = { studioProjectId: projectId, tool: "cm.decode" as const, sourceId };
    const first = await s.runs.start({ ...input, args: { maxFrames: 20, force: true } }, actor);
    const before = enqueued.length;
    const same = await s.runs.start({ ...input, args: { force: true, maxFrames: 20 } }, actor);
    expect(same).toMatchObject({ run: { id: first.run.id }, reused: true });
    expect(enqueued).toHaveLength(before);

    const otherArgs = await s.runs.start({ ...input, args: { maxFrames: 10 } }, actor);
    expect(otherArgs.reused).toBe(false);
    await s.runs.update(first.run.id, { status: "succeeded", summary: "done" });
    const again = await s.runs.start({ ...input, args: { maxFrames: 20, force: true } }, actor);
    expect(again.reused).toBe(false);
    expect(again.run.id).not.toBe(first.run.id);
  });

  it("stores the run it runs again and the follow-ups, and refuses another project's run", async () => {
    const { projectId, sourceId } = await projectWithSource();
    const other = await projectWithSource();
    const s = studio();
    const actor = studioUser(h);
    const failed = await s.runs.start(
      { studioProjectId: projectId, tool: "cm.analyze", sourceId },
      actor,
    );
    await s.runs.update(failed.run.id, {
      status: "failed",
      error: { code: "cm_failed", message: "panic", retryable: false },
    });
    const again = await s.runs.start(
      {
        studioProjectId: projectId,
        tool: "cm.analyze",
        sourceId,
        retryOf: failed.run.id,
        followUps: ["review"],
      },
      actor,
    );
    expect(again.run).toMatchObject({ retryOf: failed.run.id, data: { followUps: ["review"] } });
    expect((await s.runs.get(failed.run.id))?.run.status).toBe("failed");
    await expect(
      s.runs.start(
        {
          studioProjectId: other.projectId,
          tool: "cm.analyze",
          sourceId: other.sourceId,
          retryOf: failed.run.id,
        },
        actor,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("caps a project at five active runs", async () => {
    const { projectId, sourceId } = await projectWithSource();
    for (let frames = 1; frames <= 5; frames += 1) {
      const response = await call(h, "POST", `/api/studio/projects/${projectId}/runs`, {
        tool: "cm.decode",
        sourceId,
        args: { maxFrames: frames },
      });
      expect(response.status).toBe(201);
    }
    const sixth = await call(h, "POST", `/api/studio/projects/${projectId}/runs`, {
      tool: "cm.decode",
      sourceId,
      args: { maxFrames: 6 },
    });
    expect(sixth.status).toBe(409);
    // A duplicate of an active run is still answered.
    const duplicate = await call(h, "POST", `/api/studio/projects/${projectId}/runs`, {
      tool: "cm.decode",
      sourceId,
      args: { maxFrames: 5 },
    });
    expect(duplicate.status).toBe(200);
  });
});
