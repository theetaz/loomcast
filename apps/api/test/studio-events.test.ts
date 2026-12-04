import type {
  LiveEvent,
  StudioArtifactUpload,
  StudioComment,
  StudioNote,
  StudioRun,
  StudioSource,
} from "@loomcast/contracts";
import { ProgressReportSchema } from "@loomcast/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { progressServiceFor } from "../src/modules/progress";
import { fakeStorageTarget, randomFile, type StorageTarget } from "./storage-support";
import {
  call,
  createPipelineHarness,
  createProject,
  eventsOf,
  insertItem,
  insertWorkspace,
  json,
  LINK,
  type PipelineHarness,
  studioOf,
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

beforeEach(() => {
  h.live.length = 0;
});

const studioTypes = () =>
  h.live.filter((event) => event.type.startsWith("studio.")).map((event) => event.type);

/** The live event that `match` accepts, as soon as it is published. */
function nextEvent(match: (event: LiveEvent) => boolean): Promise<LiveEvent> {
  return new Promise((resolve) => {
    const unsubscribe = h.t.bus.subscribeLive((event) => {
      if (match(event)) {
        unsubscribe();
        resolve(event);
      }
    });
  });
}

describe("studio live events", () => {
  it("publish the project on create, update, pipeline, archive and restore", async () => {
    const project = await createProject(h, workspaceId);
    const [created] = eventsOf(h.live, "studio.project.updated");
    expect(created?.payload.project).toMatchObject({ id: project.id, workspaceId });

    await call(h, "PATCH", `/api/studio/projects/${project.id}`, { title: "Renamed" });
    await call(h, "PUT", `/api/studio/projects/${project.id}/pipeline`, {
      stages: [{ key: "idea", status: "done" }],
    });
    await call(h, "POST", `/api/studio/projects/${project.id}/archive`);
    await call(h, "POST", `/api/studio/projects/${project.id}/restore`);
    const projects = eventsOf(h.live, "studio.project.updated").map(
      (event) => event.payload.project,
    );
    expect(projects.map((entry) => entry.status)).toEqual([
      "active",
      "active",
      "active",
      "archived",
      "active",
    ]);
    expect(projects[1]?.title).toBe("Renamed");
    expect(projects[2]?.pipeline[0]?.status).toBe("done");
    // A refused write publishes nothing.
    h.live.length = 0;
    await call(h, "PUT", `/api/studio/projects/${project.id}/pipeline`, {
      stages: [{ key: "editing" }],
    });
    expect(studioTypes()).toEqual([]);
  });

  it("publish sources, runs, artifacts, notes and comments with their workspace", async () => {
    const project = await createProject(h, workspaceId);
    h.live.length = 0;
    const ids = { workspaceId, studioProjectId: project.id };

    const source = await json<StudioSource>(
      await call(h, "POST", `/api/studio/projects/${project.id}/sources`, { url: LINK }),
    );
    expect(eventsOf(h.live, "studio.source.changed").map((event) => event.payload)).toEqual([ids]);
    expect(studioTypes()).toEqual(["studio.source.changed", "studio.project.updated"]);

    h.live.length = 0;
    const { run } = await json<{ run: StudioRun }>(
      await call(h, "POST", `/api/studio/projects/${project.id}/runs`, {
        tool: "cm.analyze",
        sourceId: source.id,
      }),
    );
    expect(eventsOf(h.live, "studio.run.updated")[0]?.payload.run).toMatchObject({
      id: run.id,
      workspaceId,
      status: "queued",
    });
    const card = eventsOf(h.live, "studio.project.updated")[0]?.payload.project;
    expect(card?.activeRun?.id).toBe(run.id);

    h.live.length = 0;
    await studioOf(h).runs.update(run.id, {
      status: "running",
      progress: { phase: "breakdown", fraction: 0.62 },
    });
    expect(eventsOf(h.live, "studio.run.updated")[0]?.payload.run.progress).toEqual({
      phase: "breakdown",
      fraction: 0.62,
    });

    h.live.length = 0;
    const file = randomFile(1024);
    const { artifact } = await json<StudioArtifactUpload>(
      await call(h, "POST", `/api/studio/projects/${project.id}/artifacts`, {
        filename: "frame.png",
        mime: "image/png",
        bytes: file.bytes.length,
        sha256: file.sha256,
      }),
    );
    await call(h, "PATCH", `/api/studio/artifacts/${artifact.id}`, { pinned: true });
    expect(eventsOf(h.live, "studio.artifact.changed").map((event) => event.payload)).toEqual([
      { ...ids, artifactId: artifact.id },
      { ...ids, artifactId: artifact.id },
    ]);

    h.live.length = 0;
    const note = await json<StudioNote>(
      await call(h, "POST", `/api/studio/projects/${project.id}/notes`, { bodyMd: "A note" }),
    );
    await call(h, "DELETE", `/api/studio/notes/${note.id}`);
    expect(eventsOf(h.live, "studio.note.changed").map((event) => event.payload)).toEqual([
      ids,
      ids,
    ]);

    h.live.length = 0;
    const comment = await json<StudioComment>(
      await call(h, "POST", `/api/studio/projects/${project.id}/comments`, {
        target: { type: "project" },
        body: "Looks right.",
      }),
    );
    await call(h, "POST", `/api/studio/comments/${comment.id}/resolve`);
    expect(eventsOf(h.live, "studio.comment.changed").map((event) => event.payload)).toEqual([
      ids,
      ids,
    ]);
    const counts = eventsOf(h.live, "studio.project.updated").map(
      (event) => event.payload.project.counts.openComments,
    );
    expect(counts).toEqual([1, 0]);

    h.live.length = 0;
    await call(h, "DELETE", `/api/studio/sources/${source.id}`);
    expect(studioTypes()).toEqual(["studio.source.changed", "studio.project.updated"]);
  });

  it("publish the project when its linked item reports progress", async () => {
    const { itemId } = await insertItem(h, { workspaceId });
    const project = await createProject(h, workspaceId, { itemId });
    const published = nextEvent(
      (event) =>
        event.type === "studio.project.updated" &&
        event.payload.project.id === project.id &&
        event.payload.project.stage === "research",
    );
    await progressServiceFor(h.deps).report(workspaceId, [
      ProgressReportSchema.parse({
        itemId,
        source: "content-machine",
        path: "brands/unfolded/content/tunnel",
        steps: [{ key: "research", status: "active" }],
        revision: 1,
        reportedAt: new Date().toISOString(),
      }),
    ]);
    const event = await published;
    expect(event.type === "studio.project.updated" && event.payload.project.health).toBe("active");
  });
});
