import { KB_SNIPPET_MATCH_START } from "@loomcast/contracts";
import { researchTasks, researchVideos } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  intelFor,
  jobToken,
  type ResearchHarness,
  researchHarness,
  tiktokListing,
} from "./research-support";

let testDb: TestDb;
let h: ResearchHarness;
let other: ResearchHarness;
let tunnelPostId = "";
let transcriptPostId = "";

/** A listed page whose posts carry `captions`; answers its posts in listing order. */
async function listed(harness: ResearchHarness, handle: string, captions: readonly string[]) {
  const added = await harness.research.pages.add(
    harness.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    harness.actor,
  );
  const pageId = added?.page.id ?? "";
  const listing = tiktokListing(captions.length, { handle, from: 100 + handle.length * 10 });
  for (const [i, post] of listing.listed.entries()) post.caption = captions[i] ?? null;
  await harness.research.listings.store(pageId, listing, { source: "agent" });
  const rows = await testDb.db
    .select()
    .from(researchVideos)
    .where(eq(researchVideos.accountId, pageId));
  return captions.map((caption) => rows.find((row) => row.caption === caption));
}

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
  other = await researchHarness(testDb.db);
  const [tunnel, quiet] = await listed(h, "search.page", [
    "How a tunnel boring machine eats rock",
    "A quiet morning in the studio",
  ]);
  tunnelPostId = tunnel?.id ?? "";
  // The quiet post says what it is about only in its transcript.
  transcriptPostId = quiet?.id ?? "";
  await h.research.posts.extract({ videoIds: [transcriptPostId] }, h.actor);
  const [task] = await testDb.db
    .select()
    .from(researchTasks)
    .where(and(eq(researchTasks.videoId, transcriptPostId), eq(researchTasks.kind, "extract")));
  await h.research.ingest.intel(
    task?.id ?? "",
    intelFor(
      { platform: "tiktok", externalId: quiet?.externalId ?? "", url: quiet?.url ?? null },
      {
        transcript: "Today we pour the concrete for a cofferdam beside the river.",
        hook: {
          words: "This wall holds back a river",
          endS: 2,
          visual: null,
          onScreenText: null,
          type: null,
          patternKey: null,
        },
      },
    ),
    jobToken(h.userId, task?.jobId ?? null),
  );
  await listed(other, "elsewhere.page", ["Another tunnel boring machine, elsewhere"]);
});

afterAll(async () => {
  await testDb.drop();
});

describe("finding research posts through knowledge search", () => {
  it("finds posts by caption, scoped to the workspace", async () => {
    const hits = await h.research.posts.search({
      workspaceId: h.workspaceId,
      query: "tunnel boring",
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      kind: "research_post",
      videoId: tunnelPostId,
      workspaceId: h.workspaceId,
      platform: "tiktok",
      handle: "search.page",
      title: "@search.page: How a tunnel boring machine eats rock",
      path: `/w/${h.workspaceId}/research/posts/${tunnelPostId}`,
    });
    expect(hits[0]?.snippet).toContain(KB_SNIPPET_MATCH_START);
    expect(hits[0]?.score).toBeGreaterThan(0);
    // Without a workspace, every workspace's posts come back.
    const everywhere = await h.research.posts.search({ query: "tunnel boring" });
    expect(everywhere.map((hit) => hit.workspaceId).sort()).toEqual(
      [h.workspaceId, other.workspaceId].sort(),
    );
  });

  it("finds an extracted post by its transcript and hook words", async () => {
    const byTranscript = await h.research.posts.search({
      workspaceId: h.workspaceId,
      query: "cofferdam",
    });
    expect(byTranscript.map((hit) => hit.videoId)).toEqual([transcriptPostId]);
    expect(byTranscript[0]?.title).toBe("@search.page: This wall holds back a river");
    expect(byTranscript[0]?.snippet).toContain("cofferdam");
    const byHook = await h.research.posts.search({ workspaceId: h.workspaceId, query: "river" });
    expect(byHook.map((hit) => hit.videoId)).toEqual([transcriptPostId]);
  });

  it("answers nothing for an empty query, a stranger's workspace or no match", async () => {
    expect(await h.research.posts.search({ workspaceId: h.workspaceId, query: "  " })).toEqual([]);
    expect(await h.research.posts.search({ workspaceId: "not-an-id", query: "tunnel" })).toEqual(
      [],
    );
    expect(
      await h.research.posts.search({ workspaceId: other.workspaceId, query: "cofferdam" }),
    ).toEqual([]);
    expect(
      await h.research.posts.search({ workspaceId: h.workspaceId, query: "tunnel", limit: 1 }),
    ).toHaveLength(1);
  });
});

describe("saving a research post to knowledge", () => {
  it("makes one reference entry with the post's analysis, then answers it again", async () => {
    const saved = await h.research.posts.toKnowledge(transcriptPostId, h.actor);
    expect(saved?.created).toBe(true);
    const entry = await h.deps.kb.get(saved?.entryId ?? "");
    expect(entry).toMatchObject({
      kind: "reference",
      workspaceId: h.workspaceId,
      title: "@search.page: A build ladder.",
      tags: ["research"],
    });
    expect(entry?.kind === "reference" ? entry.reference?.analysis?.hook.text : null).toBe(
      "This wall holds back a river",
    );
    expect(await h.research.posts.toKnowledge(transcriptPostId, h.actor)).toEqual({
      entryId: saved?.entryId,
      created: false,
    });
    // A post that was only listed is saved as a plain link.
    const listedOnly = await h.research.posts.toKnowledge(tunnelPostId, h.actor);
    expect(listedOnly?.created).toBe(true);
    expect(
      await h.research.posts.toKnowledge("00000000-0000-4000-8000-000000000000", h.actor),
    ).toBeNull();
  });
});
