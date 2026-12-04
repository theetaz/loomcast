import { ProgressReportSchema, type StudioProject } from "@loomcast/contracts";
import { studioProjectItems } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { progressServiceFor } from "../src/modules/progress";
import {
  call,
  createPipelineHarness,
  createProject,
  insertItem,
  insertWorkspace,
  json,
  type PipelineHarness,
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

function setPipeline(id: string, stages: unknown[]) {
  return call(h, "PUT", `/api/studio/projects/${id}/pipeline`, { stages });
}

const statusesOf = (project: StudioProject) =>
  Object.fromEntries(project.pipeline.map((stage) => [stage.key, stage.status]));

async function report(itemId: string, revision: number, steps: unknown[]) {
  const [result] = await progressServiceFor(h.deps).report(workspaceId, [
    ProgressReportSchema.parse({
      itemId,
      source: "content-machine",
      path: "brands/unfolded/content/tunnel",
      steps,
      revision,
      reportedAt: new Date().toISOString(),
    }),
  ]);
  expect(result?.outcome).toBe("stored");
}

describe("a studio project's pipeline", () => {
  it("sets statuses, skills and notes, and follows them with its stage and health", async () => {
    const project = await createProject(h, workspaceId);
    expect(project.pipeline).toHaveLength(10);

    const response = await setPipeline(project.id, [
      { key: "idea", status: "done" },
      {
        key: "research",
        status: "active",
        skill: { name: "reverse-engineer-post", version: 5 },
        note: "Two references",
      },
      { key: "script", skill: { name: "build-ladder" } },
    ]);
    expect(response.status).toBe(200);
    const updated = await json<StudioProject>(response);
    expect(updated).toMatchObject({ stage: "research", health: "active" });
    const research = updated.pipeline[1];
    expect(research).toMatchObject({
      key: "research",
      status: "active",
      skill: { name: "reverse-engineer-post", version: 5 },
      note: "Two references",
      statusSource: "manual",
    });
    expect(research?.startedAt).not.toBeNull();
    expect(updated.pipeline[0]?.finishedAt).not.toBeNull();
    expect(updated.pipeline[2]).toMatchObject({
      status: "pending",
      skill: { name: "build-ladder", version: null },
    });

    const failed = await json<StudioProject>(
      await setPipeline(project.id, [{ key: "research", status: "failed" }]),
    );
    expect(failed.health).toBe("failed");
    const skipped = await json<StudioProject>(
      await setPipeline(project.id, [
        { key: "research", status: "done" },
        { key: "script", status: "skipped", skill: null },
      ]),
    );
    expect(skipped).toMatchObject({ stage: "research", health: "idle" });
    expect(skipped.pipeline[2]?.skill).toBeNull();
  });

  it("refuses unknown and repeated stages and archived projects", async () => {
    const project = await createProject(h, workspaceId);
    expect((await setPipeline(project.id, [{ key: "editing", status: "done" }])).status).toBe(400);
    expect((await setPipeline(project.id, [{ key: "idea" }, { key: "idea" }])).status).toBe(400);
    await call(h, "POST", `/api/studio/projects/${project.id}/archive`);
    expect((await setPipeline(project.id, [{ key: "idea", status: "done" }])).status).toBe(409);
  });

  it("shows the linked item's reported statuses and locks them", async () => {
    const { itemId } = await insertItem(h, { workspaceId, title: "Tunnels" });
    await report(itemId, 1, [
      { key: "idea", status: "done" },
      { key: "research", status: "done", skill: "reverse-engineer-post", tool: "cm analyze" },
      { key: "script", status: "active", note: "Second draft" },
    ]);
    const project = await createProject(h, workspaceId, { itemId });
    await setPipeline(project.id, [{ key: "voice", skill: { name: "voiceover" } }]).then((r) =>
      expect(r.status).toBe(200),
    );

    const detail = await json<{ project: StudioProject }>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(detail.project).toMatchObject({ stage: "script", health: "active", itemIds: [itemId] });
    expect(detail.project.pipeline.every((stage) => stage.statusSource === "reported")).toBe(true);
    expect(detail.project.pipeline[1]).toMatchObject({
      status: "done",
      skill: { name: "reverse-engineer-post", version: null },
      tool: "cm analyze",
    });
    expect(detail.project.pipeline[2]?.note).toBe("Second draft");
    // The project's own skill assignment stays.
    expect(detail.project.pipeline[3]?.skill).toEqual({ name: "voiceover", version: null });

    const locked = await setPipeline(project.id, [{ key: "voice", status: "active" }]);
    expect(locked.status).toBe(409);
    expect(
      (await setPipeline(project.id, [{ key: "voice", note: "Use the one-take voice" }])).status,
    ).toBe(200);

    await report(itemId, 2, [
      { key: "idea", status: "done" },
      { key: "research", status: "done" },
      { key: "script", status: "done" },
      { key: "voice", status: "failed", error: "The take clipped." },
    ]);
    const newer = await json<{ project: StudioProject }>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(newer.project).toMatchObject({ stage: "voice", health: "failed" });

    // Without the linked item the project's own statuses come back.
    await h.db.delete(studioProjectItems).where(eq(studioProjectItems.studioProjectId, project.id));
    const manual = await json<{ project: StudioProject }>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(manual.project.pipeline.every((stage) => stage.statusSource === "manual")).toBe(true);
    expect(statusesOf(manual.project).voice).toBe("pending");
    expect(manual.project.pipeline[3]?.note).toBe("Use the one-take voice");
  });
});
