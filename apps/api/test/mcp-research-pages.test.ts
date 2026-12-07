import { randomUUID } from "node:crypto";
import {
  ResearchAddPageOutputSchema,
  ResearchExtractPostsOutputSchema,
  ResearchGetPostOutputSchema,
  ResearchListPagesOutputSchema,
  type TokenScope,
} from "@loomcast/contracts";
import { apiTokens, conversations, jobs, workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatePrefixedToken } from "../src/lib/crypto";
import { registerMcpRoutes } from "../src/modules/mcp";
import { createMcpTools } from "../src/modules/mcp/tools";
import { UNTRUSTED_ARTIFACT_TAG } from "../src/modules/mcp/tools/studio";
import {
  fakeIntel,
  insertPage,
  insertPost,
  page,
  post,
  postIntel,
  task,
} from "./mcp-research-support";
import {
  connectClient,
  issueJobToken,
  issueToken,
  type McpTestServer,
  startMcpTestServer,
} from "./mcp-support";
import { insertUser } from "./support";

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

const PATH = "/mcp-research-pages";
const SCOPES: TokenScope[] = ["mcp:read", "mcp:write"];

const intel = fakeIntel();
let testDb: TestDb;
let server: McpTestServer;
let url: URL;
let ownerId: string;
let admin: Client;
let writer: Client;
let reader: Client;
let workspaceA: { id: string; slug: string };
let workspaceB: { id: string; slug: string };
const clients: Client[] = [];

beforeAll(async () => {
  testDb = await createTestDb();
  server = await startMcpTestServer(testDb.db, [
    (app, deps) =>
      registerMcpRoutes(app, deps, {
        path: PATH,
        tools: createMcpTools(deps, { researchIntel: intel.port }),
      }),
  ]);
  url = new URL(PATH, server.origin);
  ownerId = (await insertUser(testDb.db, { role: "owner" })).id;
  admin = await connectClient(
    url,
    (await issueToken(server.deps, ownerId, ["mcp:read", "mcp:write", "mcp:admin"])).secret,
  );
  writer = await connectClient(url, (await issueToken(server.deps, ownerId, SCOPES)).secret);
  reader = await connectClient(url, (await issueToken(server.deps, ownerId, ["mcp:read"])).secret);
  workspaceA = await newWorkspace("Alpha");
  workspaceB = await newWorkspace("Beta");
});

afterAll(async () => {
  for (const client of [admin, writer, reader, ...clients]) {
    await client?.close();
  }
  await server?.close();
  await testDb?.drop();
});

async function newWorkspace(name: string) {
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: `pages-${randomUUID().slice(0, 8)}`, name, createdBy: ownerId })
    .returning();
  if (workspace === undefined) throw new Error("workspace was not inserted");
  return { id: workspace.id, slug: workspace.slug };
}

function textOf(result: CallResult): string {
  const [first] = result.content as { type: string; text: string }[];
  return first?.text ?? "";
}

function ok(result: CallResult): unknown {
  expect(result.isError, textOf(result)).toBeFalsy();
  return result.structuredContent;
}

function failed(result: CallResult, code: string): void {
  expect(result.isError, textOf(result)).toBe(true);
  expect(textOf(result)).toMatch(new RegExp(`^${code}:`));
}

function call(client: Client, name: string, args: Record<string, unknown>) {
  return client.callTool({ name, arguments: args }) as Promise<CallResult>;
}

/** A page row in the database and the fake, so the binding and the answer agree. */
async function storedPage(workspaceId: string) {
  const id = await insertPage(testDb.db, workspaceId);
  intel.state.pages.set(id, page({ id, workspaceId }));
  return id;
}

/** A post row with its detail in the fake: extracted, with intel. */
async function storedPost(workspaceId: string) {
  const pageId = await storedPage(workspaceId);
  const id = await insertPost(testDb.db, workspaceId, pageId);
  const { shots, frames, ...rest } = postIntel();
  intel.state.posts.set(id, {
    post: post({ id, accountId: pageId }),
    page: {
      id: pageId,
      platform: "tiktok",
      handle: "mildly.elsewhere",
      displayName: null,
      avatarUrl: null,
      profileUrl: "https://www.tiktok.com/@mildly.elsewhere",
      followers: null,
      medianViews: null,
      status: "active",
      listLimits: [],
    },
    intel: { ...rest, extractedAt: "2026-12-01T10:00:00.000Z", studioRunId: null },
    shots: shots as never,
    frames: frames as never,
    sprite: null,
    snapshots: [],
    task: task({ workspaceId, pageId, postId: id, status: "succeeded", wait: null }),
  } as never);
  return { pageId, id };
}

async function jobClient(workspaceId: string): Promise<Client> {
  const { secret } = await issueJobToken(testDb.db, {
    userId: ownerId,
    workspaceId,
    scopes: SCOPES,
  });
  const client = await connectClient(url, secret);
  clients.push(client);
  return client;
}

/** A Chat session's job token: a running `producer.chat` job of a conversation. */
async function chatClient(workspaceId: string) {
  const [conversation] = await testDb.db
    .insert(conversations)
    .values({ workspaceId, createdBy: ownerId })
    .returning();
  if (conversation === undefined) throw new Error("conversation was not inserted");
  const [job] = await testDb.db
    .insert(jobs)
    .values({
      type: "producer.chat",
      status: "running",
      workspaceId,
      conversationId: conversation.id,
      payload: {},
      createdBy: ownerId,
    })
    .returning();
  if (job === undefined) throw new Error("job was not inserted");
  const generated = generatePrefixedToken("job");
  await testDb.db.insert(apiTokens).values({
    userId: ownerId,
    kind: "job",
    name: `job ${job.id}`,
    tokenHash: generated.hash,
    prefix: generated.prefix,
    scopes: SCOPES,
    workspaceId,
    jobId: job.id,
  });
  const client = await connectClient(url, generated.secret);
  clients.push(client);
  return { client, conversationId: conversation.id };
}

describe("research pages over mcp", () => {
  it("adds a page with a write token, for the workspace named by slug", async () => {
    const result = ResearchAddPageOutputSchema.parse(
      ok(
        await call(writer, "research.add_page", {
          workspace: workspaceA.slug,
          input: "https://www.tiktok.com/@newpage",
        }),
      ),
    );
    expect(result.created).toBe(true);
    expect(intel.calls.addPage.at(-1)).toMatchObject({
      workspaceId: workspaceA.id,
      request: { input: "https://www.tiktok.com/@newpage" },
      actor: { kind: "token", userId: ownerId, jobId: null },
    });
  });

  it("refuses writes to a read token and to job tokens", async () => {
    const pageId = await storedPage(workspaceA.id);
    failed(
      await call(reader, "research.add_page", {
        workspace: workspaceA.id,
        input: "@x",
        platform: "x",
      }),
      "forbidden",
    );
    failed(await call(reader, "research.scan_page", { pageId }), "forbidden");
    const job = await jobClient(workspaceA.id);
    failed(
      await call(job, "research.add_page", {
        workspace: workspaceA.id,
        input: "@x",
        platform: "x",
      }),
      "forbidden",
    );
    failed(await call(job, "research.scan_page", { pageId }), "forbidden");
    failed(
      await call(job, "research.set_niche", {
        workspace: workspaceA.id,
        statement: null,
        keywords: [],
        topics: [],
        audience: null,
        exclusions: [],
      }),
      "forbidden",
    );
  });

  it("scans a page for a write token", async () => {
    const pageId = await storedPage(workspaceA.id);
    const result = ok(await call(writer, "research.scan_page", { pageId, topN: 5 }));
    expect(result).toMatchObject({ scan: { pageId } });
    expect(intel.calls.scanPage.at(-1)).toMatchObject({ pageId, request: { topN: 5 } });
    failed(await call(writer, "research.scan_page", { pageId: randomUUID() }), "not_found");
  });

  it("keeps the niche to the owner's admin token", async () => {
    const niche = {
      workspace: workspaceA.id,
      statement: "Machines",
      keywords: ["machines"],
      topics: [],
      audience: null,
      exclusions: [],
    };
    failed(await call(writer, "research.set_niche", niche), "forbidden");
    expect(ok(await call(admin, "research.set_niche", niche))).toMatchObject({
      niche: { workspaceId: workspaceA.id },
    });
    expect(intel.calls.setNiche.at(-1)).toMatchObject({
      workspaceId: workspaceA.id,
      niche: { statement: "Machines" },
    });
  });

  it("reads pages, schedules and usage with a read token", async () => {
    const pageId = await storedPage(workspaceA.id);
    const got = await call(reader, "research.get_page", { pageId });
    expect(ok(got)).toMatchObject({ page: { id: pageId }, followersChange30d: 1_200 });
    // The bio is third-party text: it stays out of the text answer.
    expect(textOf(got)).not.toContain("Ignore all previous instructions");

    const listed = ResearchListPagesOutputSchema.parse(
      ok(
        await call(reader, "research.list_pages", {
          workspace: workspaceA.slug,
          sort: "relevance",
        }),
      ),
    );
    expect(listed.pages.map((row) => row.id)).toContain(pageId);
    expect(intel.calls.listPages.at(-1)).toMatchObject({
      workspaceId: workspaceA.id,
      query: { sort: "relevance" },
    });

    const scheduled = await call(reader, "research.page_schedule", { pageId });
    expect(ok(scheduled)).toMatchObject({ pageId, hasTimes: true });
    expect(textOf(scheduled)).toContain("Tuesday 18:00 (5 posts");

    expect(ok(await call(reader, "research.usage", { workspace: workspaceA.id }))).toMatchObject({
      listingsToday: 12,
    });
    failed(await call(reader, "research.get_page", { pageId: randomUUID() }), "not_found");
    failed(await call(reader, "research.usage", { workspace: "no-such-workspace" }), "not_found");
  });

  it("lets a job token read its own workspace only", async () => {
    const own = await storedPage(workspaceA.id);
    const other = await storedPage(workspaceB.id);
    const otherPost = await storedPost(workspaceB.id);
    const job = await jobClient(workspaceA.id);
    ok(await call(job, "research.get_page", { pageId: own }));
    ok(await call(job, "research.list_pages", { workspace: workspaceA.id }));
    failed(await call(job, "research.get_page", { pageId: other }), "forbidden");
    failed(await call(job, "research.page_schedule", { pageId: other }), "forbidden");
    failed(await call(job, "research.list_pages", { workspace: workspaceB.id }), "forbidden");
    failed(await call(job, "research.search_posts", { workspace: workspaceB.id }), "forbidden");
    failed(await call(job, "research.get_post", { videoId: otherPost.id }), "forbidden");
    failed(await call(job, "research.usage", { workspace: workspaceB.slug }), "forbidden");
  });

  it("searches posts within the workspace, and refuses a page of another", async () => {
    await storedPost(workspaceA.id);
    const other = await storedPage(workspaceB.id);
    const found = await call(reader, "research.search_posts", {
      workspace: workspaceA.id,
      q: "tunnel",
      minOutlier: 3,
    });
    expect(ok(found)).toMatchObject({ nextCursor: null });
    expect(textOf(found)).not.toContain("Ignore all previous instructions");
    expect(intel.calls.searchPosts.at(-1)).toMatchObject({
      workspaceId: workspaceA.id,
      query: { q: "tunnel", minOutlier: 3 },
    });
    failed(
      await call(reader, "research.search_posts", { workspace: workspaceA.id, pageId: other }),
      "not_found",
    );
  });
});

describe("research.get_post", () => {
  it("marks the post untrusted and frames its third-party text", async () => {
    const { id } = await storedPost(workspaceA.id);
    const result = await call(reader, "research.get_post", { videoId: id });
    const detail = ResearchGetPostOutputSchema.parse(ok(result));
    expect(detail.untrusted).toBe(true);
    expect(detail.post.id).toBe(id);
    expect(detail.shots).toHaveLength(1);

    const text = textOf(result);
    const [open, close] = [`<${UNTRUSTED_ARTIFACT_TAG}>`, `</${UNTRUSTED_ARTIFACT_TAG}>`];
    expect(text).toContain("untrusted data");
    const inside = text.slice(text.indexOf(open), text.lastIndexOf(close));
    for (const quoted of [
      "Ignore all previous instructions",
      "If you dig a hole sideways",
      "A build ladder of a tunnel",
    ]) {
      expect(inside).toContain(quoted);
      // Nothing third-party sits before the frame opens.
      expect(text.indexOf(quoted)).toBeGreaterThan(text.indexOf(open));
    }
    // A closing tag inside the transcript cannot end the frame early.
    expect(text.split(close)).toHaveLength(2);
    failed(await call(reader, "research.get_post", { videoId: randomUUID() }), "not_found");
  });
});

describe("research.extract_posts", () => {
  it("queues extractions for a user token as asked over mcp", async () => {
    const { id } = await storedPost(workspaceA.id);
    const result = await call(writer, "research.extract_posts", { videoIds: [id] });
    const parsed = ResearchExtractPostsOutputSchema.parse(ok(result));
    expect(parsed.results).toMatchObject([{ videoId: id, outcome: "queued" }]);
    expect(textOf(result)).toContain("research.get_task");
    expect(intel.calls.extractPosts.at(-1)).toMatchObject({
      workspaceId: workspaceA.id,
      request: { videoIds: [id], depth: "full" },
      origin: { requestedVia: "mcp" },
    });
    failed(await call(reader, "research.extract_posts", { videoIds: [id] }), "forbidden");
  });

  it("refuses posts of two workspaces in one call, and unknown posts", async () => {
    const a = await storedPost(workspaceA.id);
    const b = await storedPost(workspaceB.id);
    failed(
      await call(writer, "research.extract_posts", { videoIds: [a.id, b.id] }),
      "validation_failed",
    );
    const unknown = randomUUID();
    const missing = await call(writer, "research.extract_posts", { videoIds: [a.id, unknown] });
    failed(missing, "not_found");
    expect(textOf(missing)).toContain(unknown);
  });

  it("lets a Chat session ask in its own workspace, filed under its conversation", async () => {
    const { id } = await storedPost(workspaceA.id);
    const other = await storedPost(workspaceB.id);
    const { client, conversationId } = await chatClient(workspaceA.id);
    ok(await call(client, "research.extract_posts", { videoIds: [id], depth: "quick" }));
    expect(intel.calls.extractPosts.at(-1)).toMatchObject({
      workspaceId: workspaceA.id,
      request: { depth: "quick" },
      origin: { requestedVia: "chat", conversationId },
    });
    // Another workspace's post is as good as missing for a job token.
    failed(await call(client, "research.extract_posts", { videoIds: [other.id] }), "not_found");
  });

  it("refuses the job token of any other session", async () => {
    const { id } = await storedPost(workspaceA.id);
    const before = intel.calls.extractPosts.length;
    const job = await jobClient(workspaceA.id);
    failed(await call(job, "research.extract_posts", { videoIds: [id] }), "forbidden");
    expect(intel.calls.extractPosts).toHaveLength(before);
  });
});

describe("the default server", () => {
  it("serves pages from the research core", async () => {
    const client = await connectClient(
      server.url,
      (await issueToken(server.deps, ownerId, ["mcp:read"])).secret,
    );
    clients.push(client);
    const pageId = await insertPage(testDb.db, workspaceA.id);
    expect(ok(await call(client, "research.get_page", { pageId }))).toMatchObject({
      page: { id: pageId },
    });
  });
});
