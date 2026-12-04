import { randomUUID } from "node:crypto";
import type { StudioProjectDetail, StudioSource } from "@loomcast/contracts";
import { kbEntries, studioRuns } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  call,
  createPipelineHarness,
  createProject,
  insertAsset,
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

function addSource(projectId: string, body: unknown) {
  return call(h, "POST", `/api/studio/projects/${projectId}/sources`, body);
}

async function detail(projectId: string) {
  return json<StudioProjectDetail>(await call(h, "GET", `/api/studio/projects/${projectId}`));
}

describe("studio sources", () => {
  it("stores a public link with its platform, once per project", async () => {
    const project = await createProject(h, workspaceId);
    const response = await addSource(project.id, {
      url: "https://www.tiktok.com/@mildly.elsewhere/video/7300000000000000001?utm_source=x",
    });
    expect(response.status).toBe(201);
    const source = await json<StudioSource>(response);
    expect(source).toMatchObject({
      kind: "link",
      url: "https://tiktok.com/@mildly.elsewhere/video/7300000000000000001",
      platform: "tiktok",
      assetId: null,
      facts: {},
    });
    const again = await json<StudioSource>(
      await addSource(project.id, {
        url: "https://m.tiktok.com/@mildly.elsewhere/video/7300000000000000001",
      }),
    );
    expect(again.id).toBe(source.id);
    expect((await detail(project.id)).sources).toHaveLength(1);
  });

  it("refuses links that are not public https post links", async () => {
    const project = await createProject(h, workspaceId);
    for (const url of [
      "http://www.instagram.com/reel/DAbc/",
      "https://vimeo.com/1",
      "https://user:pw@www.instagram.com/reel/DAbc/",
      "https://instagram.com.example.net/reel/DAbc/",
    ]) {
      expect((await addSource(project.id, { url })).status, url).toBe(400);
    }
  });

  it("takes an upload only as a ready reference file of the workspace", async () => {
    const project = await createProject(h, workspaceId);
    const ready = await insertAsset(h.db, { workspaceId, itemId: null, kind: "reference_media" });
    const pending = await insertAsset(h.db, {
      workspaceId,
      itemId: null,
      kind: "reference_media",
      status: "pending",
    });
    const voice = await insertAsset(h.db, { workspaceId, itemId: null, kind: "voice" });
    const elsewhere = await insertAsset(h.db, {
      workspaceId: await insertWorkspace(h),
      itemId: null,
      kind: "reference_media",
    });
    for (const assetId of [pending, voice, elsewhere, randomUUID()]) {
      expect((await addSource(project.id, { assetId, title: "clip.mp4" })).status).toBe(400);
    }
    const source = await json<StudioSource>(
      await addSource(project.id, { assetId: ready, title: "clip.mp4" }),
    );
    expect(source).toMatchObject({ kind: "upload", assetId: ready, title: "clip.mp4", url: null });
  });

  it("adds a Library item or a Knowledge reference of the workspace", async () => {
    const project = await createProject(h, workspaceId);
    const { itemId } = await insertItem(h, { workspaceId, title: "Bridges" });
    const item = await json<StudioSource>(await addSource(project.id, { itemId }));
    expect(item).toMatchObject({ kind: "library_item", itemId, title: "Bridges" });
    const [entry] = await h.db
      .insert(kbEntries)
      .values({ workspaceId, kind: "reference", title: "A good reel", createdVia: "ui" })
      .returning();
    const reference = await json<StudioSource>(
      await addSource(project.id, { kbEntryId: entry?.id }),
    );
    expect(reference).toMatchObject({ kind: "reference", kbEntryId: entry?.id });
    const { itemId: foreign } = await insertItem(h, { workspaceId: await insertWorkspace(h) });
    expect((await addSource(project.id, { itemId: foreign })).status).toBe(400);
  });

  it("deletes a source and keeps its runs", async () => {
    const project = await createProject(h, workspaceId);
    const source = await json<StudioSource>(
      await addSource(project.id, { url: "https://youtu.be/abcdEFGHijk" }),
    );
    const [run] = await h.db
      .insert(studioRuns)
      .values({
        studioProjectId: project.id,
        workspaceId,
        sourceId: source.id,
        tool: "cm.decode",
        executor: "agent",
        requestedVia: "ui",
      })
      .returning();
    expect((await call(h, "DELETE", `/api/studio/sources/${source.id}`)).status).toBe(204);
    expect((await call(h, "DELETE", `/api/studio/sources/${source.id}`)).status).toBe(404);
    const [kept] = await h.db
      .select()
      .from(studioRuns)
      .where(eq(studioRuns.id, run?.id ?? ""));
    expect(kept?.sourceId).toBeNull();
    expect((await detail(project.id)).sources).toEqual([]);
  });

  it("refuses sources on an archived project and an unknown project", async () => {
    const project = await createProject(h, workspaceId);
    await call(h, "POST", `/api/studio/projects/${project.id}/archive`);
    expect((await addSource(project.id, { url: "https://youtu.be/abcdEFGHijk" })).status).toBe(409);
    expect((await addSource(randomUUID(), { url: "https://youtu.be/abcdEFGHijk" })).status).toBe(
      404,
    );
  });
});
