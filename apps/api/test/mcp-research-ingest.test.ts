import { randomUUID } from "node:crypto";
import {
  ResearchFinalizeFramesOutputSchema,
  ResearchIngestIntelOutputSchema,
  ResearchIngestListingOutputSchema,
  ResearchPutFramesOutputSchema,
  type ResearchTaskStatus,
} from "@loomcast/contracts";
import { jobs, researchTasks, workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { registerMcpRoutes } from "../src/modules/mcp";
import { createMcpTools } from "../src/modules/mcp/tools";
import {
  fakeIntel,
  insertPage,
  insertPost,
  insertResearchJob,
  postIntel,
  profileListing,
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

const PATH = "/mcp-research-ingest";
const SHA = "a".repeat(64);

const intel = fakeIntel();
let testDb: TestDb;
let server: McpTestServer;
let url: URL;
let ownerId: string;
let owner: Client;
let workspaceA: string;
let workspaceB: string;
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
  owner = await connectClient(
    url,
    (await issueToken(server.deps, ownerId, ["mcp:read", "mcp:write", "mcp:admin"])).secret,
  );
  workspaceA = await newWorkspace();
  workspaceB = await newWorkspace();
});

beforeEach(() => {
  intel.state.framesBudgetFull = false;
  intel.state.refuseIngest = undefined;
});

afterAll(async () => {
  for (const client of [owner, ...clients]) {
    await client?.close();
  }
  await server?.close();
  await testDb?.drop();
});

async function newWorkspace(): Promise<string> {
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: `ingest-${randomUUID().slice(0, 8)}`, name: "Ingest", createdBy: ownerId })
    .returning();
  if (workspace === undefined) throw new Error("workspace was not inserted");
  return workspace.id;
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

async function connect(secret: string): Promise<Client> {
  const client = await connectClient(url, secret);
  clients.push(client);
  return client;
}

/** A page with a list task, and the task's research job token. */
async function listTask(workspaceId = workspaceA, taskStatus?: ResearchTaskStatus) {
  const accountId = await insertPage(testDb.db, workspaceId);
  const job = await insertResearchJob(testDb.db, {
    userId: ownerId,
    workspaceId,
    accountId,
    ...(taskStatus === undefined ? {} : { taskStatus }),
  });
  return { ...job, accountId, client: await connect(job.secret) };
}

/** A post with an extract task, and the task's research job token. */
async function extractTask(workspaceId = workspaceA, taskStatus?: ResearchTaskStatus) {
  const accountId = await insertPage(testDb.db, workspaceId);
  const videoId = await insertPost(testDb.db, workspaceId, accountId);
  const job = await insertResearchJob(testDb.db, {
    userId: ownerId,
    workspaceId,
    accountId,
    videoId,
    ...(taskStatus === undefined ? {} : { taskStatus }),
  });
  return { ...job, accountId, videoId, client: await connect(job.secret) };
}

function frame(taskId: string, which: "cover" | "sprite" = "cover") {
  return {
    taskId,
    frame: which,
    mime: "image/webp",
    bytes: 20_000,
    sha256: SHA,
    width: 320,
    height: 568,
  };
}

/** One call of each ingest tool for `taskId`, with valid arguments. */
function everyIngestCall(taskId: string): [string, Record<string, unknown>][] {
  return [
    ["research.ingest_listing", { taskId, listing: profileListing() }],
    ["research.ingest_intel", { taskId, intel: postIntel() }],
    ["research.put_frames", frame(taskId)],
    ["research.finalize_frames", { taskId, assetIds: [randomUUID()] }],
  ];
}

function ingestCalls(): number {
  const { ingestListing, ingestIntel, putFrame, finalizeFrames } = intel.calls;
  return ingestListing.length + ingestIntel.length + putFrame.length + finalizeFrames.length;
}

describe("research ingest tools with the task's own job token", () => {
  it("stores a listing for its list task", async () => {
    const { taskId, jobId, accountId, client } = await listTask();
    const result = ResearchIngestListingOutputSchema.parse(
      ok(await call(client, "research.ingest_listing", { taskId, listing: profileListing() })),
    );
    expect(result).toMatchObject({ pageId: accountId, created: 1 });
    expect(intel.calls.ingestListing.at(-1)?.task).toEqual({
      id: taskId,
      workspaceId: workspaceA,
      kind: "list",
      pageId: accountId,
      postId: null,
      jobId,
    });
  });

  it("stores intel and frames for its extract task", async () => {
    const { taskId, jobId, accountId, videoId, client } = await extractTask();
    const stored = ResearchIngestIntelOutputSchema.parse(
      ok(await call(client, "research.ingest_intel", { taskId, intel: postIntel() })),
    );
    expect(stored).toEqual({ videoId, written: true });
    expect(intel.calls.ingestIntel.at(-1)?.task).toEqual({
      id: taskId,
      workspaceId: workspaceA,
      kind: "extract",
      pageId: accountId,
      postId: videoId,
      jobId,
    });

    const put = await call(client, "research.put_frames", frame(taskId));
    const { assetId, upload } = ResearchPutFramesOutputSchema.parse(ok(put));
    expect(upload?.method).toBe("PUT");
    expect(textOf(put)).toContain("research.finalize_frames");

    const finalized = ResearchFinalizeFramesOutputSchema.parse(
      ok(await call(client, "research.finalize_frames", { taskId, assetIds: [assetId] })),
    );
    expect(finalized.frames).toEqual([{ assetId, frame: "cover", status: "ready" }]);
  });

  it("answers frames_budget for a sprite over budget and still takes the cover", async () => {
    const { taskId, client } = await extractTask();
    intel.state.framesBudgetFull = true;
    failed(await call(client, "research.put_frames", frame(taskId, "sprite")), "frames_budget");
    ok(await call(client, "research.put_frames", frame(taskId, "cover")));
  });

  it("answers the service's own task checks as the tools do", async () => {
    const { taskId, client } = await extractTask();
    intel.state.refuseIngest = "not_your_task";
    failed(
      await call(client, "research.ingest_intel", { taskId, intel: postIntel() }),
      "forbidden",
    );
    intel.state.refuseIngest = "task_ended";
    failed(await call(client, "research.ingest_intel", { taskId, intel: postIntel() }), "conflict");
    expect(intel.calls.ingestIntel.at(-1)).toMatchObject({
      actor: { kind: "token", userId: ownerId },
    });
  });

  it("refuses a frame over its cap before the service sees it", async () => {
    const { taskId, client } = await extractTask();
    const before = intel.calls.putFrame.length;
    const result = await call(client, "research.put_frames", { ...frame(taskId), bytes: 50_000 });
    expect(result.isError).toBe(true);
    expect(intel.calls.putFrame).toHaveLength(before);
  });

  it("refuses a tool of the other task kind", async () => {
    const list = await listTask();
    const extract = await extractTask();
    failed(
      await call(list.client, "research.ingest_intel", { taskId: list.taskId, intel: postIntel() }),
      "conflict",
    );
    failed(await call(list.client, "research.put_frames", frame(list.taskId)), "conflict");
    failed(
      await call(extract.client, "research.ingest_listing", {
        taskId: extract.taskId,
        listing: profileListing(),
      }),
      "conflict",
    );
  });
});

describe("research ingest tools refuse every other caller", () => {
  it("refuses user tokens, the owner's admin token included", async () => {
    const { taskId } = await extractTask();
    const writer = await connect(
      (await issueToken(server.deps, ownerId, ["mcp:read", "mcp:write"])).secret,
    );
    const before = ingestCalls();
    for (const client of [owner, writer]) {
      for (const [tool, args] of everyIngestCall(taskId)) {
        failed(await call(client, tool, args), "forbidden");
      }
    }
    expect(ingestCalls()).toBe(before);
  });

  it("refuses another task's job token in the same workspace", async () => {
    const target = await extractTask();
    const other = await extractTask();
    const before = ingestCalls();
    for (const [tool, args] of everyIngestCall(target.taskId)) {
      const result = await call(other.client, tool, args);
      failed(result, "forbidden");
      expect(textOf(result)).toContain("another task");
    }
    expect(ingestCalls()).toBe(before);
  });

  it("refuses a research job token of another workspace", async () => {
    const target = await extractTask(workspaceA);
    const other = await extractTask(workspaceB);
    const before = ingestCalls();
    for (const [tool, args] of everyIngestCall(target.taskId)) {
      failed(await call(other.client, tool, args), "forbidden");
    }
    expect(ingestCalls()).toBe(before);
  });

  it("refuses the token of a job that is not a research job, even when the task names it", async () => {
    const target = await extractTask();
    const { secret, job } = await issueJobToken(testDb.db, {
      userId: ownerId,
      workspaceId: workspaceA,
      scopes: ["mcp:read", "mcp:write"],
    });
    const session = await connect(secret);
    for (const [tool, args] of everyIngestCall(target.taskId)) {
      failed(await call(session, tool, args), "forbidden");
    }
    await testDb.db
      .update(researchTasks)
      .set({ jobId: job.id })
      .where(eq(researchTasks.id, target.taskId));
    const before = ingestCalls();
    for (const [tool, args] of everyIngestCall(target.taskId)) {
      failed(await call(session, tool, args), "forbidden");
    }
    expect(ingestCalls()).toBe(before);
  });

  it("refuses a task that has ended while its job still runs", async () => {
    for (const status of ["succeeded", "failed", "cancelled"] as const) {
      const list = await listTask(workspaceA, status);
      const listed = await call(list.client, "research.ingest_listing", {
        taskId: list.taskId,
        listing: profileListing(),
      });
      failed(listed, "conflict");
      expect(textOf(listed)).toContain(`ended (${status})`);
      const extract = await extractTask(workspaceA, status);
      for (const [tool, args] of everyIngestCall(extract.taskId).slice(1)) {
        failed(await call(extract.client, tool, args), "conflict");
      }
    }
  });

  it("turns the token away once its job has ended", async () => {
    const { taskId, jobId, client } = await extractTask();
    await testDb.db.update(jobs).set({ status: "succeeded" }).where(eq(jobs.id, jobId));
    await expect(
      call(client, "research.ingest_intel", { taskId, intel: postIntel() }),
    ).rejects.toThrow();
  });

  it("refuses a job token naming a task that does not exist", async () => {
    const { client } = await extractTask();
    // A job token is bound to its workspace: an unknown task is outside it.
    failed(
      await call(client, "research.ingest_intel", { taskId: randomUUID(), intel: postIntel() }),
      "forbidden",
    );
    const deleted = await extractTask();
    await testDb.db.delete(researchTasks).where(eq(researchTasks.id, deleted.taskId));
    failed(
      await call(deleted.client, "research.ingest_intel", {
        taskId: deleted.taskId,
        intel: postIntel(),
      }),
      "forbidden",
    );
  });
});
