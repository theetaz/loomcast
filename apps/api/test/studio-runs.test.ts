import { randomUUID } from "node:crypto";
import type {
  StudioArtifact,
  StudioArtifactDetail,
  StudioRun,
  StudioRunDetail,
  StudioSource,
  ToolRunTarget,
} from "@loomcast/contracts";
import { apiTokens, jobEvents, jobs, type StudioRunRow } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createStudioService, type RunExecutor, type StudioActor } from "../src/modules/studio";
import {
  call,
  createPipelineHarness,
  createProject,
  insertAsset,
  insertItem,
  insertWorkspace,
  json,
  LINK,
  type PipelineHarness,
  studioUser,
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

async function insertJob(): Promise<string> {
  const [job] = await h.db
    .insert(jobs)
    .values({ type: "tool.run", workspaceId, payload: {}, createdBy: h.userId })
    .returning();
  if (job === undefined) throw new Error("job was not inserted");
  return job.id;
}

/** An executor that queues a job row per run and records every call. */
function fakeExecutor() {
  const enqueued: { run: StudioRunRow; target: ToolRunTarget }[] = [];
  const cancelled: string[] = [];
  const executor: RunExecutor = {
    async enqueue(_tx, run, target) {
      enqueued.push({ run, target });
      return { jobId: await insertJob() };
    },
    async cancel(run) {
      cancelled.push(run.id);
    },
  };
  return { executor, enqueued, cancelled };
}

async function addSource(projectId: string, body: unknown): Promise<StudioSource> {
  return json<StudioSource>(
    await call(h, "POST", `/api/studio/projects/${projectId}/sources`, body),
  );
}

async function jobToken(jobId: string): Promise<StudioActor> {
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
      jobId,
    })
    .returning();
  if (token === undefined) throw new Error("token was not inserted");
  return { kind: "token", tokenId: token.id, userId: h.userId, jobId };
}

describe("studio runs", () => {
  it("checks the tool and its arguments", async () => {
    const project = await createProject(h, workspaceId, { source: { url: LINK } });
    const runs = (body: unknown) =>
      call(h, "POST", `/api/studio/projects/${project.id}/runs`, body);
    const detail = await json<{ sources: StudioSource[] }>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    const sourceId = detail.sources[0]?.id;
    expect((await runs({ tool: "cm.post.schedule", sourceId })).status).toBe(400);
    expect((await runs({ tool: "cm.analyze", sourceId, args: { noOcr: "yes" } })).status).toBe(400);
    expect((await runs({ tool: "cm.analyze", sourceId, args: { deep: true } })).status).toBe(400);
    expect((await runs({ tool: "cm.analyze" })).status).toBe(400);
    expect((await runs({ tool: "cm.analyze", sourceId: randomUUID() })).status).toBe(400);

    // The app's executor queues a tool.run job; with no studio agent the run waits as queued.
    const response = await runs({ tool: "cm.analyze", sourceId, args: { noStems: true } });
    expect(response.status).toBe(201);
    const { run: created, reused } = await json<{ run: StudioRun; reused: boolean }>(response);
    expect(reused).toBe(false);
    expect(created).toMatchObject({
      tool: "cm.analyze",
      toolLabel: "Analyse",
      status: "queued",
      stage: "research",
      executor: "agent",
      args: { noStems: true },
      jobId: expect.any(String),
      requestedVia: "ui",
      requestedBy: { kind: "user", userId: h.userId },
      sourceId,
    });
    const [job] = await h.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, created.jobId ?? ""));
    expect(job).toMatchObject({ type: "tool.run", status: "queued" });
  });

  it("hands each run to the executor once, with its target", async () => {
    const { executor, enqueued } = fakeExecutor();
    const studio = createStudioService({ ...h.deps, runExecutor: executor });
    const project = await createProject(h, workspaceId);
    const link = await addSource(project.id, { url: LINK });
    const assetId = await insertAsset(h.db, { workspaceId, itemId: null, kind: "reference_media" });
    const upload = await addSource(project.id, { assetId, title: "clip.mp4" });

    const first = await studio.runs.create(
      { studioProjectId: project.id, tool: "cm.decode", sourceId: link.id },
      studioUser(h),
    );
    const second = await studio.runs.create(
      { studioProjectId: project.id, tool: "cm.download", sourceId: upload.id, stage: "idea" },
      studioUser(h),
    );
    expect(enqueued.map((call) => call.run.id)).toEqual([first.id, second.id]);
    expect(enqueued[0]?.target).toEqual({ kind: "url", url: LINK.replace("www.", "") });
    expect(enqueued[1]?.target).toEqual({
      kind: "asset",
      assetId,
      filename: "reference_media.bin",
    });
    expect(first.jobId).not.toBeNull();
    expect(second.stage).toBe("idea");
  });

  it("refuses a source a tool cannot run on yet", async () => {
    const project = await createProject(h, workspaceId);
    const { itemId } = await insertItem(h, { workspaceId });
    const item = await addSource(project.id, { itemId });
    const response = await call(h, "POST", `/api/studio/projects/${project.id}/runs`, {
      tool: "cm.analyze",
      sourceId: item.id,
    });
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      "unsupported_source",
    );
  });

  it("cancels through the executor, and a queued job ends at once", async () => {
    const { executor, cancelled } = fakeExecutor();
    const studio = createStudioService({ ...h.deps, runExecutor: executor });
    const project = await createProject(h, workspaceId);
    const link = await addSource(project.id, { url: LINK });
    const run = await studio.runs.create(
      { studioProjectId: project.id, tool: "cm.analyze", sourceId: link.id },
      studioUser(h),
    );
    const asked = await studio.runs.cancel(run.id, studioUser(h));
    expect(cancelled).toEqual([run.id]);
    expect(asked.status).toBe("queued");

    const { run: queued } = await json<{ run: StudioRun }>(
      await call(h, "POST", `/api/studio/projects/${project.id}/runs`, {
        tool: "cm.decode",
        sourceId: link.id,
      }),
    );
    expect((await call(h, "POST", `/api/studio/runs/${queued.id}/cancel`)).status).toBe(200);
    // The queued job is cancelled at once; the run follows it through the job hooks.
    const done = await vi.waitFor(async () => {
      const read = await json<{ run: StudioRun }>(
        await call(h, "GET", `/api/studio/runs/${queued.id}`),
      );
      expect(read.run).toMatchObject({ status: "cancelled", error: { code: "cancelled" } });
      return read.run;
    });
    expect(done.finishedAt).not.toBeNull();
    const again = await json<StudioRun>(
      await call(h, "POST", `/api/studio/runs/${queued.id}/cancel`),
    );
    expect(again.status).toBe("cancelled");
  });

  it("follows an executor's reports and merges a success's facts into the source", async () => {
    const { executor } = fakeExecutor();
    const studio = createStudioService({ ...h.deps, runExecutor: executor });
    const project = await createProject(h, workspaceId);
    const link = await addSource(project.id, { url: LINK });
    const run = await studio.runs.create(
      { studioProjectId: project.id, tool: "cm.analyze", sourceId: link.id },
      studioUser(h),
    );
    const found = await studio.runs.findByJob(run.jobId ?? "");
    expect(found?.id).toBe(run.id);

    const running = await studio.runs.update(run.id, {
      status: "running",
      progress: { phase: "breakdown", done: 5, total: 8, fraction: 0.62 },
    });
    expect(running).toMatchObject({ status: "running", progress: { fraction: 0.62 } });
    expect(running?.startedAt).not.toBeNull();

    const succeeded = await studio.runs.update(run.id, {
      status: "succeeded",
      summary: "cm analyze finished: 14 shots, 71 s.",
      data: { shots: 14, durationMs: 71_000, reviewed: false, handle: "mildly.elsewhere", x: 1 },
    });
    expect(succeeded).toMatchObject({
      status: "succeeded",
      progress: null,
      summary: expect.any(String),
    });
    expect(succeeded?.finishedAt).not.toBeNull();
    const detail = await json<{ sources: StudioSource[] }>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(detail.sources[0]).toMatchObject({
      title: "@mildly.elsewhere",
      facts: { shots: 14, durationMs: 71_000, reviewed: false, handle: "mildly.elsewhere" },
    });
    expect(await studio.runs.update(randomUUID(), { status: "failed" })).toBeNull();
  });

  it("records an outside agent's run, and refuses job tokens", async () => {
    const studio = createStudioService(h.deps);
    const project = await createProject(h, workspaceId);
    const link = await addSource(project.id, { url: "https://youtu.be/abcdEFGHijk" });
    const { run, created } = await studio.runs.record(
      {
        studioProjectId: project.id,
        tool: "cm.voice.clone",
        sourceId: link.id,
        status: "running",
        startedAt: "2026-12-01T10:00:00.000Z",
      },
      studioUser(h),
    );
    expect(created).toBe(true);
    expect(run).toMatchObject({
      executor: "external",
      status: "running",
      tool: "cm.voice.clone",
      toolLabel: "cm.voice.clone",
      requestedVia: "mcp",
      startedAt: "2026-12-01T10:00:00.000Z",
    });
    const updated = await studio.runs.record(
      {
        studioProjectId: project.id,
        runId: run.id,
        tool: "cm.voice.clone",
        status: "succeeded",
        summary: "Voice saved.",
        data: { durationMs: 12_000 },
      },
      studioUser(h),
    );
    expect(updated).toMatchObject({ created: false, run: { id: run.id, status: "succeeded" } });

    const jobId = await insertJob();
    await expect(
      studio.runs.record(
        { studioProjectId: project.id, tool: "cm.say", status: "succeeded" },
        await jobToken(jobId),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("shows a run with its artifacts and the end of its log", async () => {
    const { executor } = fakeExecutor();
    const studio = createStudioService({ ...h.deps, runExecutor: executor });
    const project = await createProject(h, workspaceId);
    const link = await addSource(project.id, { url: LINK });
    const run = await studio.runs.create(
      { studioProjectId: project.id, tool: "cm.decode", sourceId: link.id },
      studioUser(h),
    );
    await h.db.insert(jobEvents).values([
      { jobId: run.jobId ?? "", seq: 1, kind: "log", data: { level: "debug", message: "split" } },
      { jobId: run.jobId ?? "", seq: 2, kind: "status", data: { state: "frames" } },
      { jobId: run.jobId ?? "", seq: 3, kind: "log", data: { level: "debug", message: "frames" } },
    ]);
    await studio.artifacts.add(
      {
        studioProjectId: project.id,
        runId: run.id,
        kind: "document",
        role: "decode.transcript",
        title: "Transcript",
        text: "[0:00] Do you know how a hole becomes a tunnel?",
      },
      studioUser(h),
    );
    const detail = await json<StudioRunDetail>(await call(h, "GET", `/api/studio/runs/${run.id}`));
    expect(detail.log).toEqual(["split", "frames"]);
    expect(detail.run.artifactCount).toBe(1);
    expect(detail.artifacts).toMatchObject([
      { role: "decode.transcript", hasText: true, origin: "run", sourceId: link.id, position: 0 },
    ]);
    expect((await call(h, "GET", `/api/studio/runs/${randomUUID()}`)).status).toBe(404);
  });
});

describe("studio artifacts", () => {
  it("stores a run's text once per role and content, for its own job token only", async () => {
    const { executor } = fakeExecutor();
    const studio = createStudioService({ ...h.deps, runExecutor: executor });
    const project = await createProject(h, workspaceId);
    const link = await addSource(project.id, { url: LINK });
    const run = await studio.runs.create(
      { studioProjectId: project.id, tool: "cm.analyze", sourceId: link.id },
      studioUser(h),
    );
    const agent = await jobToken(run.jobId ?? "");
    const input = {
      studioProjectId: project.id,
      runId: run.id,
      kind: "document" as const,
      role: "analysis.workflow",
      title: "Remake workflow",
      text: "# Workflow",
    };
    const first = await studio.artifacts.add(input, agent);
    const again = await studio.artifacts.add(input, agent);
    expect(again).toMatchObject({ created: false, artifact: { id: first.artifact.id } });
    expect(first.artifact.createdBy).toEqual({
      kind: "agent",
      userId: h.userId,
      label: "Studio agent",
    });
    const second = await studio.artifacts.add({ ...input, text: "# Another" }, agent);
    expect(second.artifact.position).toBe(1);

    const otherJob = await jobToken(await insertJob());
    await expect(studio.artifacts.add(input, otherJob)).rejects.toMatchObject({ status: 403 });
    await expect(
      studio.artifacts.add({ ...input, runId: undefined }, otherJob),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      studio.artifacts.add({ ...input, text: "x".repeat(512 * 1024 + 1) }, studioUser(h)),
    ).rejects.toMatchObject({ status: 400 });

    const read = await json<StudioArtifactDetail>(
      await call(h, "GET", `/api/studio/artifacts/${first.artifact.id}`),
    );
    expect(read).toMatchObject({ text: "# Workflow", textBytes: 10, hasText: true });
  });

  it("pins, renames and deletes an artifact; another project's is not found", async () => {
    const studio = createStudioService(h.deps);
    const project = await createProject(h, workspaceId);
    const { artifact } = await studio.artifacts.add(
      {
        studioProjectId: project.id,
        kind: "document",
        role: "note",
        title: "Facts",
        text: "Two sources.",
      },
      studioUser(h),
    );
    expect(artifact.origin).toBe("upload");
    const pinned = await json<StudioArtifact>(
      await call(h, "PATCH", `/api/studio/artifacts/${artifact.id}`, {
        pinned: true,
        title: "FACTS",
      }),
    );
    expect(pinned).toMatchObject({ pinned: true, title: "FACTS" });
    expect((await call(h, "DELETE", `/api/studio/artifacts/${artifact.id}`)).status).toBe(204);
    expect((await call(h, "GET", `/api/studio/artifacts/${artifact.id}`)).status).toBe(404);
    expect(
      (await call(h, "PATCH", `/api/studio/artifacts/${randomUUID()}`, { pinned: true })).status,
    ).toBe(404);
  });
});
