import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  McpToolError,
  type ResearchCoreForMcp,
  type ResearchTaskRef,
  researchIntelFromCore,
} from "../src/modules/mcp/tools";
import type { StudioActor } from "../src/modules/studio/actor";
import { niche, page, post, postIntel, profileListing, task, USAGE } from "./mcp-research-support";

const ACTOR: StudioActor = {
  kind: "token",
  tokenId: randomUUID(),
  userId: randomUUID(),
  jobId: null,
};

/** A core whose every lookup finds nothing, recording what it was asked. */
function emptyCore() {
  const seen: Record<string, unknown[]> = {};
  const record =
    <T>(name: string, answer: T) =>
    async (...args: unknown[]) => {
      seen[name] = args;
      return answer;
    };
  const core: ResearchCoreForMcp = {
    niche: { put: record("niche.put", null) },
    pages: {
      list: record("pages.list", null),
      add: record("pages.add", null),
      detail: record("pages.detail", null),
      schedule: record("pages.schedule", null),
    },
    posts: {
      list: record("posts.list", null),
      get: record("posts.get", null),
      extract: record("posts.extract", { results: [] }),
      search: record("posts.search", []),
    },
    scans: { create: record("scans.create", null) },
    tasks: { get: record("tasks.get", null) },
    ingest: {
      listing: record("ingest.listing", {
        pageId: "p",
        created: 0,
        updated: 0,
        snapshots: 0,
        queuedExtractions: 0,
      }),
      intel: record("ingest.intel", { videoId: "v", written: false }),
      putFrame: record("ingest.putFrame", { assetId: "a", upload: null }),
      finalizeFrames: record("ingest.finalizeFrames", { frames: [] }),
    },
    usage: { get: record("usage.get", null) },
  };
  return { core, seen };
}

async function notFound(promise: Promise<unknown>): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(McpToolError);
  expect((error as McpToolError).code).toBe("not_found");
}

describe("researchIntelFromCore", () => {
  it("answers not_found where the core finds no workspace or page", async () => {
    const { core } = emptyCore();
    const port = researchIntelFromCore(core);
    const workspaceId = randomUUID();
    await notFound(port.addPage(workspaceId, { input: "@a", platform: "x" }, ACTOR));
    await notFound(port.listPages(workspaceId, {}));
    await notFound(port.searchPosts(workspaceId, {}));
    await notFound(port.usage(workspaceId));
    await notFound(port.setNiche(workspaceId, niche(workspaceId), ACTOR));
    await notFound(port.scanPage(randomUUID(), { topN: 8, depth: "full" }, ACTOR));
    // Single records come back as null, for the tool to answer.
    expect(await port.getPage(randomUUID())).toBeNull();
    expect(await port.getPost(randomUUID())).toBeNull();
    expect(await port.getTask(randomUUID())).toBeNull();
    expect(await port.pageSchedule(randomUUID())).toBeNull();
  });

  it("passes calls through with their ids, query and actor", async () => {
    const { core, seen } = emptyCore();
    const workspaceId = randomUUID();
    const found = post();
    core.posts.list = async (...args) => {
      seen["posts.list"] = args;
      return { items: [found], nextCursor: "next" };
    };
    core.pages.list = async () => [page({ workspaceId })];
    core.usage.get = async () => USAGE;
    const port = researchIntelFromCore(core);

    expect(await port.searchPosts(workspaceId, { q: "tunnel" })).toEqual({
      posts: [found],
      nextCursor: "next",
    });
    expect(seen["posts.list"]).toEqual([workspaceId, { q: "tunnel" }]);
    expect(await port.listPages(workspaceId, {})).toHaveLength(1);
    expect(await port.usage(workspaceId)).toBe(USAGE);

    const request = { videoIds: [found.id], depth: "quick" as const };
    await port.extractPosts(workspaceId, request, ACTOR, { requestedVia: "mcp" });
    expect(seen["posts.extract"]).toEqual([request, ACTOR, { interactive: true }]);
    const conversationId = randomUUID();
    await port.extractPosts(workspaceId, request, ACTOR, { requestedVia: "chat", conversationId });
    expect(seen["posts.extract"]).toEqual([request, ACTOR, { interactive: true, conversationId }]);

    await port.searchResearch({ q: "tunnel", limit: 5 });
    expect(seen["posts.search"]).toEqual([{ query: "tunnel", limit: 5 }]);
    await port.searchResearch({ q: "tunnel", workspaceId, limit: 5 });
    expect(seen["posts.search"]).toEqual([{ query: "tunnel", workspaceId, limit: 5 }]);
  });

  it("hands ingest calls the task id and the job token's actor", async () => {
    const { core, seen } = emptyCore();
    const port = researchIntelFromCore(core);
    const row = task();
    const ref: ResearchTaskRef = {
      id: row.id,
      workspaceId: row.workspaceId,
      kind: "extract",
      pageId: row.pageId,
      postId: row.postId,
      jobId: randomUUID(),
    };
    const actor: StudioActor = { ...ACTOR, jobId: ref.jobId };
    const listing = profileListing();
    await port.ingestListing({ ...ref, kind: "list", postId: null }, listing, actor);
    expect(seen["ingest.listing"]).toEqual([ref.id, listing, actor]);
    const intel = postIntel() as never;
    await port.ingestIntel(ref, intel, actor);
    expect(seen["ingest.intel"]).toEqual([ref.id, intel, actor]);
    const frame = {
      frame: "cover" as const,
      mime: "image/webp" as const,
      bytes: 10,
      sha256: "a".repeat(64),
      width: 1,
      height: 1,
    };
    await port.putFrame(ref, frame, actor);
    expect(seen["ingest.putFrame"]).toEqual([ref.id, frame, actor]);
    await port.finalizeFrames(ref, ["x"], actor);
    expect(seen["ingest.finalizeFrames"]).toEqual([ref.id, ["x"], actor]);
  });
});
