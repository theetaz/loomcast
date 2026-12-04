import { randomUUID } from "node:crypto";
import { type ResearchTask, ResearchTaskOutputSchema } from "@loomcast/contracts";
import { workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerMcpRoutes } from "../src/modules/mcp";
import { createMcpTools } from "../src/modules/mcp/tools";
import { fakeIntel, insertPage, insertPost, insertResearchJob, task } from "./mcp-research-support";
import {
  connectClient,
  issueJobToken,
  issueToken,
  type McpTestServer,
  startMcpTestServer,
} from "./mcp-support";
import { insertUser } from "./support";

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

const PATH = "/mcp-research-tasks";

const intel = fakeIntel();
let testDb: TestDb;
let server: McpTestServer;
let url: URL;
let ownerId: string;
let reader: Client;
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
  reader = await connectClient(url, (await issueToken(server.deps, ownerId, ["mcp:read"])).secret);
  workspaceA = await newWorkspace();
  workspaceB = await newWorkspace();
});

afterAll(async () => {
  for (const client of [reader, ...clients]) {
    await client?.close();
  }
  await server?.close();
  await testDb?.drop();
});

async function newWorkspace(): Promise<string> {
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: `tasks-${randomUUID().slice(0, 8)}`, name: "Tasks", createdBy: ownerId })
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

/** An extract task row in the database and in the fake, queued unless told otherwise. */
async function storedTask(workspaceId = workspaceA, fields: Partial<ResearchTask> = {}) {
  const pageId = await insertPage(testDb.db, workspaceId);
  const postId = await insertPost(testDb.db, workspaceId, pageId);
  const { taskId } = await insertResearchJob(testDb.db, {
    userId: ownerId,
    workspaceId,
    accountId: pageId,
    videoId: postId,
    taskStatus: "queued",
  });
  const row = task({ id: taskId, workspaceId, pageId, postId, ...fields });
  intel.state.tasks.set(taskId, row);
  return row;
}

/** Resolves once the fake has been asked for `taskId` (after the wait started listening). */
function nextRead(taskId: string): Promise<void> {
  return new Promise((resolve) => {
    intel.state.onGetTask = (id) => {
      if (id === taskId) {
        intel.state.onGetTask = undefined;
        resolve();
      }
    };
  });
}

function end(row: ResearchTask, status: ResearchTask["status"]) {
  const ended = { ...row, status, wait: null, finishedAt: new Date().toISOString() };
  intel.state.tasks.set(row.id, ended);
  server.deps.bus.publish({ type: "research.task.updated", payload: { task: ended } });
  return ended;
}

describe("research.get_task", () => {
  it("answers at once without waitSeconds, saying how to wait", async () => {
    const row = await storedTask();
    const result = await call(reader, "research.get_task", { taskId: row.id });
    expect(ResearchTaskOutputSchema.parse(ok(result)).task).toMatchObject({
      id: row.id,
      status: "queued",
    });
    expect(textOf(result)).toContain("(no studio Mac is online)");
    expect(textOf(result)).toContain("waitSeconds");
  });

  it("answers at once for a task that has ended", async () => {
    const row = await storedTask(workspaceA, { status: "succeeded", wait: null });
    const started = performance.now();
    const result = await call(reader, "research.get_task", { taskId: row.id, waitSeconds: 50 });
    expect(ResearchTaskOutputSchema.parse(ok(result)).task.status).toBe("succeeded");
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(textOf(result)).toContain(`research.get_post {videoId: "${row.postId}"}`);
  });

  it("holds the answer until the task ends", async () => {
    const row = await storedTask();
    const read = nextRead(row.id);
    const started = performance.now();
    const pending = call(reader, "research.get_task", { taskId: row.id, waitSeconds: 50 });
    await read;
    // Another task ending, or this one moving on without ending, does not answer the call.
    end(await storedTask(), "failed");
    server.deps.bus.publish({
      type: "research.task.updated",
      payload: { task: { ...row, status: "running", wait: null } },
    });
    end(row, "succeeded");
    const answered = ResearchTaskOutputSchema.parse(ok(await pending));
    expect(answered.task.status).toBe("succeeded");
    expect(performance.now() - started).toBeLessThan(20_000);
  });

  it("answers with the task as it is when waitSeconds pass first", async () => {
    const row = await storedTask();
    const started = performance.now();
    const result = await call(reader, "research.get_task", { taskId: row.id, waitSeconds: 1 });
    expect(ResearchTaskOutputSchema.parse(ok(result)).task.status).toBe("queued");
    expect(performance.now() - started).toBeGreaterThanOrEqual(950);
  });

  it("is open to a job token for its own workspace only", async () => {
    const own = await storedTask(workspaceA, { status: "succeeded", wait: null });
    const other = await storedTask(workspaceB);
    const { secret } = await issueJobToken(testDb.db, {
      userId: ownerId,
      workspaceId: workspaceA,
      scopes: ["mcp:read"],
    });
    const job = await connectClient(url, secret);
    clients.push(job);
    ok(await call(job, "research.get_task", { taskId: own.id }));
    failed(await call(job, "research.get_task", { taskId: other.id }), "forbidden");
    failed(await call(reader, "research.get_task", { taskId: randomUUID() }), "not_found");
  });
});
