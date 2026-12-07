import { randomUUID } from "node:crypto";
import type {
  ProgressReport,
  StudioArtifact,
  StudioProject,
  StudioProjectDetail,
  StudioStageReview,
} from "@loomcast/contracts";
import { ProgressReportSchema } from "@loomcast/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { progressServiceFor } from "../src/modules/progress";
import {
  call,
  createPipelineHarness,
  createProject,
  eventsOf,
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

beforeEach(() => {
  h.live.length = 0;
});

async function addScript(projectId: string, text = "If you dig a hole…"): Promise<StudioArtifact> {
  const response = await call(h, "POST", `/api/studio/projects/${projectId}/artifacts/text`, {
    role: "script.draft",
    title: "Script v1",
    text,
  });
  expect(response.status).toBe(201);
  return json<StudioArtifact>(response);
}

function requestReview(projectId: string, body: Record<string, unknown>) {
  return call(h, "POST", `/api/studio/projects/${projectId}/reviews`, {
    stage: "script",
    summary: "Script v1 and the storyboard. **Check the hook.**",
    ...body,
  });
}

async function stageOf(projectId: string, key: string) {
  const detail = await json<StudioProjectDetail>(
    await call(h, "GET", `/api/studio/projects/${projectId}`),
  );
  return { stage: detail.project.pipeline.find((stage) => stage.key === key), detail };
}

describe("stage reviews", () => {
  it("asks for a review, shows it on the project and sets the stage active", async () => {
    const project = await createProject(h, workspaceId);
    const script = await addScript(project.id);
    h.live.length = 0;

    const response = await requestReview(project.id, { artifactIds: [script.id] });
    expect(response.status).toBe(201);
    const review = await json<StudioStageReview>(response);
    expect(review).toMatchObject({
      studioProjectId: project.id,
      stage: "script",
      round: 1,
      state: "requested",
      artifactIds: [script.id],
      requestedBy: { kind: "user", userId: h.userId },
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
    });

    const { stage, detail } = await stageOf(project.id, "script");
    expect(stage).toMatchObject({ status: "active", statusSource: "manual" });
    expect(detail.reviews.map((entry) => entry.id)).toEqual([review.id]);

    const [event] = eventsOf(h.live, "studio.review.updated");
    expect(event?.payload).toEqual({ workspaceId, review });
    expect(eventsOf(h.live, "studio.project.updated").at(-1)?.payload.project.id).toBe(project.id);
  });

  it("asks an open review again in place, and refuses artifacts of other projects", async () => {
    const project = await createProject(h, workspaceId);
    const other = await createProject(h, workspaceId, { title: "Another" });
    const foreign = await addScript(other.id);
    const bad = await requestReview(project.id, { artifactIds: [foreign.id] });
    expect(bad.status).toBe(400);
    expect((await requestReview(project.id, { stage: "editing" })).status).toBe(400);
    expect((await requestReview(project.id, { summary: " " })).status).toBe(400);

    const first = await json<StudioStageReview>(await requestReview(project.id, {}));
    const script = await addScript(project.id);
    const again = await requestReview(project.id, {
      summary: "Now with v2",
      artifactIds: [script.id],
    });
    expect(again.status).toBe(200);
    expect(await json<StudioStageReview>(again)).toMatchObject({
      id: first.id,
      round: 1,
      summary: "Now with v2",
      artifactIds: [script.id],
    });
    const list = await json<{ items: StudioStageReview[] }>(
      await call(h, "GET", `/api/studio/projects/${project.id}/reviews`),
    );
    expect(list.items).toHaveLength(1);
    expect((await call(h, "GET", `/api/studio/projects/${randomUUID()}/reviews`)).status).toBe(404);
  });

  it("approves a review: the stage is done and the review closed", async () => {
    const project = await createProject(h, workspaceId);
    const review = await json<StudioStageReview>(await requestReview(project.id, {}));
    h.live.length = 0;

    const response = await call(h, "POST", `/api/studio/reviews/${review.id}/approve`, {});
    expect(response.status).toBe(200);
    const approved = await json<StudioStageReview>(response);
    expect(approved).toMatchObject({
      id: review.id,
      state: "approved",
      decidedBy: { kind: "user", userId: h.userId },
      decisionNote: null,
    });
    expect(approved.decidedAt).not.toBeNull();
    const { stage } = await stageOf(project.id, "script");
    expect(stage).toMatchObject({ status: "done" });
    expect(stage?.finishedAt).not.toBeNull();
    expect(eventsOf(h.live, "studio.review.updated").at(-1)?.payload.review.state).toBe("approved");

    const twice = await call(h, "POST", `/api/studio/reviews/${review.id}/approve`, {});
    expect(twice.status).toBe(409);
    expect(
      (await call(h, "POST", `/api/studio/reviews/${review.id}/request-changes`, { note: "x" }))
        .status,
    ).toBe(409);
    expect((await call(h, "POST", `/api/studio/reviews/${randomUUID()}/approve`, {})).status).toBe(
      404,
    );
  });

  it("asks for changes with a note: the stage is active again and the next ask is round 2", async () => {
    const project = await createProject(h, workspaceId);
    const review = await json<StudioStageReview>(await requestReview(project.id, {}));
    const noNote = await call(h, "POST", `/api/studio/reviews/${review.id}/request-changes`, {});
    expect(noNote.status).toBe(400);

    const response = await call(h, "POST", `/api/studio/reviews/${review.id}/request-changes`, {
      note: "Shorter hook, and cut beat 3.",
    });
    expect(response.status).toBe(200);
    expect(await json<StudioStageReview>(response)).toMatchObject({
      state: "changes_requested",
      decisionNote: "Shorter hook, and cut beat 3.",
    });
    const { stage } = await stageOf(project.id, "script");
    expect(stage).toMatchObject({ status: "active", note: "Shorter hook, and cut beat 3." });
    expect(stage?.finishedAt).toBeNull();

    const next = await requestReview(project.id, { summary: "v2 with a shorter hook" });
    expect(next.status).toBe(201);
    expect(await json<StudioStageReview>(next)).toMatchObject({ round: 2, state: "requested" });
    const list = await json<{ items: StudioStageReview[] }>(
      await call(h, "GET", `/api/studio/projects/${project.id}/reviews`),
    );
    expect(list.items.map((entry) => [entry.round, entry.state])).toEqual([
      [2, "requested"],
      [1, "changes_requested"],
    ]);
  });

  it("leaves a reported stage's status alone and refuses an archived project", async () => {
    const { itemId } = await insertItem(h, { workspaceId, title: "Reported" });
    const report: ProgressReport = ProgressReportSchema.parse({
      itemId,
      source: "content-machine",
      path: "brands/unfolded/content/reported",
      steps: [{ key: "script", status: "active" }],
      revision: 1,
      reportedAt: new Date().toISOString(),
    });
    await progressServiceFor(h.deps).report(workspaceId, [report]);
    const project = await createProject(h, workspaceId, { itemId });
    const review = await json<StudioStageReview>(await requestReview(project.id, {}));
    await call(h, "POST", `/api/studio/reviews/${review.id}/approve`, { note: "Good" });
    const { stage } = await stageOf(project.id, "script");
    expect(stage).toMatchObject({ status: "active", statusSource: "reported" });

    const archived: StudioProject = await createProject(h, workspaceId, { title: "Old" });
    await call(h, "POST", `/api/studio/projects/${archived.id}/archive`);
    expect((await requestReview(archived.id, {})).status).toBe(409);
  });

  it("lets only a person decide", async () => {
    const project = await createProject(h, workspaceId);
    const review = await json<StudioStageReview>(await requestReview(project.id, {}));
    const studio = studioOf(h);
    await expect(
      studio.reviews.approve(
        review.id,
        {},
        { kind: "token", tokenId: randomUUID(), userId: h.userId },
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("lists comments since the round began on its stage and its artifacts", async () => {
    const project = await createProject(h, workspaceId);
    const script = await addScript(project.id);
    const comment = (target: { type: string; id: string | null }, body: string) =>
      call(h, "POST", `/api/studio/projects/${project.id}/comments`, { target, body });
    await comment({ type: "stage", id: "script" }, "Before the review");
    const review = await json<StudioStageReview>(
      await requestReview(project.id, { artifactIds: [script.id] }),
    );
    await comment({ type: "stage", id: "script" }, "On the stage");
    await comment({ type: "artifact", id: script.id }, "On the script");
    await comment({ type: "stage", id: "voice" }, "Another stage");
    await comment({ type: "project", id: null }, "The project");

    const comments = await studioOf(h).reviews.commentsSince(review);
    expect(comments.map((entry) => entry.body)).toEqual(["On the stage", "On the script"]);
  });
});
