import { createHash, randomUUID } from "node:crypto";
import type { ContentItem, StudioProjectDetail } from "@loomcast/contracts";
import {
  assets,
  contentVersions,
  scheduledPosts,
  studioArtifacts,
  studioProjectItems,
} from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  call,
  createPipelineHarness,
  createProject,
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

/** A ready studio file of the workspace and the artifact holding it. */
async function fileArtifact(
  studioProjectId: string,
  kind: "video" | "image",
  status: "ready" | "pending" = "ready",
) {
  const sha256 = createHash("sha256").update(randomUUID()).digest("hex");
  const mime = kind === "video" ? "video/mp4" : "image/png";
  const [asset] = await h.db
    .insert(assets)
    .values({
      workspaceId,
      kind: "studio",
      status,
      bucket: "loomcast-media",
      storageKey: `workspaces/${workspaceId}/studio/${sha256}`,
      filename: kind === "video" ? "render.mp4" : "cover.png",
      mime,
      bytes: 2_048,
      sha256,
      width: 1080,
      height: 1920,
    })
    .returning();
  const [artifact] = await h.db
    .insert(studioArtifacts)
    .values({
      studioProjectId,
      workspaceId,
      kind,
      role: kind === "video" ? "render.video" : "render.cover",
      title: asset?.filename ?? kind,
      assetId: asset?.id,
      origin: "upload",
    })
    .returning();
  if (asset === undefined || artifact === undefined) throw new Error("not inserted");
  return { asset, artifact };
}

function send(artifactId: string, body: Record<string, unknown>) {
  return call(h, "POST", `/api/studio/artifacts/${artifactId}/library-item`, body);
}

describe("send to library", () => {
  it("makes a draft item of a video, on the same stored object, linked to the project", async () => {
    const project = await createProject(h, workspaceId);
    const { asset, artifact } = await fileArtifact(project.id, "video");
    const response = await send(artifact.id, {
      format: "reel",
      title: "How a hole becomes a tunnel",
    });
    expect(response.status).toBe(201);
    const item = await json<ContentItem>(response);
    expect(item).toMatchObject({
      workspaceId,
      title: "How a hole becomes a tunnel",
      format: "reel",
    });
    expect(["idea", "script", "storyboard", "voice", "render"]).toContain(item.state);

    const media = await h.db.select().from(assets).where(eq(assets.itemId, item.id));
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject({
      kind: "media",
      status: "ready",
      storageKey: asset.storageKey,
      sha256: asset.sha256,
      mime: "video/mp4",
    });
    const [version] = await h.db
      .select()
      .from(contentVersions)
      .where(eq(contentVersions.id, item.currentVersionId ?? ""));
    expect(version?.media).toEqual([{ assetId: media[0]?.id, type: "video" }]);
    const links = await h.db
      .select()
      .from(studioProjectItems)
      .where(eq(studioProjectItems.studioProjectId, project.id));
    expect(links.map((link) => link.itemId)).toEqual([item.id]);
    const detail = await json<StudioProjectDetail>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(detail.project.itemIds).toEqual([item.id]);
    // Nothing is scheduled.
    expect(
      await h.db.select().from(scheduledPosts).where(eq(scheduledPosts.itemId, item.id)),
    ).toEqual([]);
  });

  it("sends an image as an image post", async () => {
    const project = await createProject(h, workspaceId);
    const { artifact } = await fileArtifact(project.id, "image");
    const item = await json<ContentItem>(
      await send(artifact.id, { format: "image", title: "Cover" }),
    );
    const [media] = await h.db.select().from(assets).where(eq(assets.itemId, item.id));
    expect(media).toMatchObject({ kind: "media", mime: "image/png" });
  });

  it("refuses a document, a file that is not ready and a missing title", async () => {
    const project = await createProject(h, workspaceId);
    const document = await call(h, "POST", `/api/studio/projects/${project.id}/artifacts/text`, {
      role: "script.draft",
      title: "Script",
      text: "01  If you dig…",
    });
    const script = await json<{ id: string }>(document);
    expect((await send(script.id, { format: "reel", title: "Script" })).status).toBe(400);
    const { artifact } = await fileArtifact(project.id, "video", "pending");
    expect((await send(artifact.id, { format: "reel", title: "Render" })).status).toBe(400);
    expect((await send(artifact.id, { format: "reel" })).status).toBe(400);
    expect((await send(randomUUID(), { format: "reel", title: "Nothing" })).status).toBe(404);
  });
});
