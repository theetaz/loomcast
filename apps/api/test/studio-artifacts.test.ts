import { randomUUID } from "node:crypto";
import type {
  StudioArtifact,
  StudioArtifactUpload,
  StudioProjectDetail,
  StudioRun,
  StudioSource,
} from "@loomcast/contracts";
import { jobs } from "@loomcast/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStudioService } from "../src/modules/studio";
import { fakeStorageTarget, putUpload, randomFile, type StorageTarget } from "./storage-support";
import {
  call,
  createPipelineHarness,
  createProject,
  insertWorkspace,
  json,
  LINK,
  type PipelineHarness,
  studioUser,
} from "./studio-support";

let h: PipelineHarness;
let target: StorageTarget;
let workspaceId: string;

beforeAll(async () => {
  target = await fakeStorageTarget();
  h = await createPipelineHarness({ config: { storage: target.config } });
  workspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h?.close();
  await target?.close();
});

function startUpload(projectId: string, file: { bytes: Buffer; sha256: string }, body = {}) {
  return call(h, "POST", `/api/studio/projects/${projectId}/artifacts`, {
    filename: "frame-001.png",
    mime: "image/png",
    bytes: file.bytes.length,
    sha256: file.sha256,
    ...body,
  });
}

describe("files as project artifacts", () => {
  it("uploads, verifies and lists a file, once per content", async () => {
    const project = await createProject(h, workspaceId);
    const file = randomFile(4 * 1024);
    const response = await startUpload(project.id, file, { title: "Reference frame" });
    expect(response.status).toBe(201);
    const { artifact, upload } = await json<StudioArtifactUpload>(response);
    expect(artifact).toMatchObject({
      kind: "image",
      role: "upload",
      title: "Reference frame",
      origin: "upload",
      hasText: false,
      runId: null,
      asset: { kind: "studio", status: "pending", itemId: null, sha256: file.sha256 },
      createdBy: { kind: "user", userId: h.userId },
    });
    expect(upload).not.toBeNull();

    const early = await call(h, "POST", `/api/studio/artifacts/${artifact.id}/finalize`);
    expect(early.status).toBe(409);
    expect(
      (await putUpload(upload ?? { url: "", method: "PUT", headers: {} }, file.bytes)).ok,
    ).toBe(true);
    const finalized = await json<StudioArtifact>(
      await call(h, "POST", `/api/studio/artifacts/${artifact.id}/finalize`),
    );
    expect(finalized.asset?.status).toBe("ready");

    // The workspace already holds those bytes: nothing to upload the second time.
    const again = await json<StudioArtifactUpload>(await startUpload(project.id, file));
    expect(again.upload).toBeNull();
    expect(again.artifact.asset?.id).toBe(artifact.asset?.id);

    const detail = await json<StudioProjectDetail>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(detail.project.counts.artifacts).toBe(2);
    expect(detail.project.cover).toEqual({ assetId: artifact.asset?.id, type: "image" });
  });

  it("files a run's outputs once per role and SHA-256, so a requeued run adds nothing twice", async () => {
    const project = await createProject(h, workspaceId);
    const source = await json<StudioSource>(
      await call(h, "POST", `/api/studio/projects/${project.id}/sources`, { url: LINK }),
    );
    const studio = createStudioService({
      ...h.deps,
      runExecutor: {
        async enqueue() {
          const [job] = await h.db
            .insert(jobs)
            .values({ type: "tool.run", workspaceId, payload: {}, createdBy: h.userId })
            .returning();
          return { jobId: job?.id ?? null };
        },
        async cancel() {},
      },
    });
    const run: StudioRun = await studio.runs.create(
      { studioProjectId: project.id, tool: "cm.decode", sourceId: source.id },
      studioUser(h),
    );
    const file = randomFile(2 * 1024);
    const input = {
      studioProjectId: project.id,
      runId: run.id,
      role: "decode.frames",
      filename: "frame-001.jpg",
      mime: "image/jpeg" as const,
      bytes: file.bytes.length,
      sha256: file.sha256,
    };
    const first = await studio.artifacts.upload(input, studioUser(h));
    const second = await studio.artifacts.upload(input, studioUser(h));
    expect(second).toMatchObject({ created: false, artifact: { id: first.artifact.id } });
    expect(first.artifact).toMatchObject({ origin: "run", sourceId: source.id, position: 0 });
    const other = randomFile(2 * 1024);
    const next = await studio.artifacts.upload(
      { ...input, filename: "frame-002.jpg", bytes: other.bytes.length, sha256: other.sha256 },
      studioUser(h),
    );
    expect(next.artifact.position).toBe(1);
  });

  it("files each artifact under a stage: named, the run's, else its role's", async () => {
    const project = await createProject(h, workspaceId);
    const source = await json<StudioSource>(
      await call(h, "POST", `/api/studio/projects/${project.id}/sources`, { url: LINK }),
    );
    const studio = createStudioService({
      ...h.deps,
      runExecutor: {
        async enqueue() {
          const [job] = await h.db
            .insert(jobs)
            .values({ type: "tool.run", workspaceId, payload: {}, createdBy: h.userId })
            .returning();
          return { jobId: job?.id ?? null };
        },
        async cancel() {},
      },
    });
    const run: StudioRun = await studio.runs.create(
      { studioProjectId: project.id, tool: "cm.decode", sourceId: source.id, stage: "visuals" },
      studioUser(h),
    );
    const add = (input: { role: string; runId?: string; stage?: "voice" }) =>
      studio.artifacts.add(
        { studioProjectId: project.id, kind: "document", title: input.role, text: "x", ...input },
        studioUser(h),
      );
    expect((await add({ role: "decode.transcript", runId: run.id })).artifact.stage).toBe(
      "visuals",
    );
    expect((await add({ role: "analysis.workflow" })).artifact.stage).toBe("research");
    expect((await add({ role: "storyboard" })).artifact.stage).toBe("script");
    expect((await add({ role: "decode.frames" })).artifact.stage).toBeNull();
    expect((await add({ role: "analysis.notes", stage: "voice" })).artifact.stage).toBe("voice");

    const text = await call(h, "POST", `/api/studio/projects/${project.id}/artifacts/text`, {
      role: "notes.look",
      title: "Look notes",
      text: "Warm, low sun",
      stage: "visuals",
    });
    expect(text.status).toBe(201);
    expect((await json<StudioArtifact>(text)).stage).toBe("visuals");
    const script = await call(h, "POST", `/api/studio/projects/${project.id}/artifacts/text`, {
      role: "script.draft",
      title: "Script",
      text: "Line one",
    });
    expect((await json<StudioArtifact>(script)).stage).toBe("script");

    const detail = await json<StudioProjectDetail>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(detail.artifacts.map((artifact) => artifact.stage).sort()).toEqual(
      [null, "research", "script", "script", "visuals", "visuals", "voice"].sort(),
    );
  });

  it("refuses files over the cap or of another type, and unknown projects", async () => {
    const project = await createProject(h, workspaceId);
    const file = randomFile(1024);
    expect((await startUpload(project.id, file, { bytes: 500 * 1024 * 1024 + 1 })).status).toBe(
      400,
    );
    expect((await startUpload(project.id, file, { mime: "application/zip" })).status).toBe(400);
    expect((await startUpload(randomUUID(), file)).status).toBe(404);
    expect((await call(h, "POST", `/api/studio/artifacts/${randomUUID()}/finalize`)).status).toBe(
      404,
    );
  });
});
