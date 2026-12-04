import { randomUUID } from "node:crypto";
import {
  ProgressReportSchema,
  type StudioProject,
  type StudioProjectDetail,
} from "@loomcast/contracts";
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

const link = (projectId: string, itemId: string) =>
  call(h, "PUT", `/api/studio/projects/${projectId}/items/${itemId}`);
const unlink = (projectId: string, itemId: string) =>
  call(h, "DELETE", `/api/studio/projects/${projectId}/items/${itemId}`);

describe("library items of a studio project", () => {
  it("links items in order, the first as primary, and shows them on the project page", async () => {
    const project = await createProject(h, workspaceId);
    const first = await insertItem(h, { workspaceId, title: "Tunnels", level: "render" });
    const second = await insertItem(h, { workspaceId, title: "Tunnels, part two" });

    const linked = await json<StudioProject>(await link(project.id, first.itemId));
    expect(linked).toMatchObject({
      itemIds: [first.itemId],
      format: "reel",
      cover: { assetId: first.posterAssetId, type: "image" },
    });
    await link(project.id, second.itemId);
    const again = await json<StudioProject>(await link(project.id, first.itemId));
    expect(again.itemIds).toEqual([first.itemId, second.itemId]);

    const detail = await json<StudioProjectDetail>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(detail.items.map((item) => item.title)).toEqual(["Tunnels", "Tunnels, part two"]);

    const after = await json<StudioProject>(await unlink(project.id, first.itemId));
    expect(after.itemIds).toEqual([second.itemId]);
    expect((await unlink(project.id, first.itemId)).status).toBe(404);
  });

  it("keeps an item in one project and in its own workspace", async () => {
    const project = await createProject(h, workspaceId);
    const other = await createProject(h, workspaceId);
    const { itemId } = await insertItem(h, { workspaceId });
    await link(project.id, itemId);
    const taken = await link(other.id, itemId);
    expect(taken.status).toBe(409);
    expect(
      ((await taken.json()) as { error: { details: { reason: string } } }).error.details.reason,
    ).toBe("item_linked");
    const { itemId: foreign } = await insertItem(h, { workspaceId: await insertWorkspace(h) });
    expect((await link(project.id, foreign)).status).toBe(400);
    expect((await link(project.id, randomUUID())).status).toBe(400);
    expect((await link(randomUUID(), itemId)).status).toBe(404);
  });

  it("follows the primary item's progress report while it is linked", async () => {
    const project = await createProject(h, workspaceId);
    const { itemId } = await insertItem(h, { workspaceId });
    await progressServiceFor(h.deps).report(workspaceId, [
      ProgressReportSchema.parse({
        itemId,
        source: "content-machine",
        path: "brands/unfolded/content/tunnel",
        steps: [
          { key: "idea", status: "done" },
          { key: "research", status: "active" },
        ],
        revision: 1,
        reportedAt: new Date().toISOString(),
      }),
    ]);
    const linked = await json<StudioProject>(await link(project.id, itemId));
    expect(linked).toMatchObject({ stage: "research", health: "active" });
    expect(linked.pipeline[0]?.statusSource).toBe("reported");
    const unlinked = await json<StudioProject>(await unlink(project.id, itemId));
    expect(unlinked).toMatchObject({ stage: "idea", health: "idle" });
    expect(unlinked.pipeline[0]?.statusSource).toBe("manual");
  });
});
