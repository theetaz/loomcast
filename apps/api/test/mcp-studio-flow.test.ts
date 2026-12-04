import { randomUUID } from "node:crypto";
import {
  ContentCreateIdeaOutputSchema,
  ContentGetOutputSchema,
  type ContentItem,
  type CreateStudioLibraryItemRequest,
  type CreateStudioSkillRunRequest,
  type DevicesCapacity,
  DevicesCapacitySchema,
  StudioAddArtifactOutputSchema,
  type StudioArtifact,
  StudioCreateProjectOutputSchema,
  StudioGetRunOutputSchema,
  type StudioRun,
  StudioRunOutputSchema,
  StudioRunToolOutputSchema,
  StudioSendToLibraryOutputSchema,
  studioTools,
  type TokenScope,
} from "@loomcast/contracts";
import { apiTokens, conversations, jobs, workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModuleDeps } from "../src/deps";
import { generatePrefixedToken } from "../src/lib/crypto";
import { registerMcpRoutes } from "../src/modules/mcp";
import {
  createMcpTools,
  type McpToolOverrides,
  type RunRequestOrigin,
} from "../src/modules/mcp/tools";
import { describeRun, describeWait } from "../src/modules/mcp/tools/studio";
import { studioServiceFor } from "../src/modules/studio";
import type { StudioActor } from "../src/modules/studio/actor";
import {
  connectClient,
  issueJobToken,
  issueToken,
  type McpTestServer,
  startMcpTestServer,
} from "./mcp-support";
import { insertUser } from "./support";

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

const LINK = "https://www.instagram.com/reel/DAbc123/";
const FLOW_PATH = "/mcp-flow";

/** What the fake phase 2 services were asked, newest last. */
const calls = {
  createRun: [] as { clientRequestId?: string; followUps?: string[]; requestedVia?: string }[],
  review: [] as { runId: string; actor: StudioActor; origin: RunRequestOrigin }[],
  skill: [] as {
    projectId: string;
    request: CreateStudioSkillRunRequest;
    origin: RunRequestOrigin;
  }[],
  text: [] as { projectId: string; role: string; actor: StudioActor }[],
  library: [] as { artifactId: string; request: CreateStudioLibraryItemRequest }[],
  capacity: [] as string[],
};
let libraryItem: ContentItem | null = null;

const CAPACITY: DevicesCapacity = {
  devices: [
    {
      id: randomUUID(),
      name: "Mac mini",
      online: true,
      agentVersion: "0.9.0",
      cm: { version: "1.4.0" },
      classes: {
        producer: { slots: 1, busy: 0 },
        render: { slots: 1, busy: 0 },
        tool: { slots: 2, busy: 1 },
      },
      running: [
        {
          jobId: randomUUID(),
          runId: null,
          label: "cm analyze",
          startedAt: new Date(0).toISOString(),
        },
      ],
    },
    {
      id: randomUUID(),
      name: "MacBook Pro",
      online: false,
      agentVersion: null,
      cm: null,
      classes: {
        producer: { slots: 0, busy: 0 },
        render: { slots: 0, busy: 0 },
        tool: { slots: 0, busy: 0 },
      },
      running: [],
    },
  ],
  queued: { producer: 0, render: 0, tool: 3 },
};

/**
 * Recording stand-ins for the studio services the tools call, so each test sees what was asked.
 * Starting a run and writing text pass through to the real services.
 */
function fakeServices(deps: ModuleDeps): McpToolOverrides {
  const studio = studioServiceFor(deps);

  async function derived(runId: string, patch: Partial<StudioRun>): Promise<StudioRun> {
    const detail = await studio.runs.get(runId);
    if (detail === null) throw new Error("no run");
    return { ...detail.run, ...patch };
  }

  return {
    runs: {
      async start(input, actor) {
        calls.createRun.push({
          ...(input.clientRequestId === undefined
            ? {}
            : { clientRequestId: input.clientRequestId }),
          ...(input.followUps === undefined ? {} : { followUps: input.followUps }),
          ...(input.requestedVia === undefined ? {} : { requestedVia: input.requestedVia }),
        });
        // The real run service, without its follow-up review: a review needs a studio Mac.
        const { followUps: _followUps, ...plain } = input;
        return studio.runs.start(plain, actor);
      },
      async review(runId, actor, origin = {}) {
        calls.review.push({ runId, actor, origin: origin as RunRequestOrigin });
        const run = await derived(runId, {
          id: randomUUID(),
          kind: "review",
          tool: "studio.review",
          toolLabel: "Eye review",
          status: "queued",
          parentRunId: runId,
          wait: { reason: "device_offline", deviceId: randomUUID(), deviceName: "Mac mini" },
          requestedVia: origin.requestedVia ?? "mcp",
          conversationId: origin.conversationId ?? null,
        });
        return { run, reused: false };
      },
      async runSkill(input) {
        const { studioProjectId, requestedVia, conversationId, ...request } = input;
        calls.skill.push({
          projectId: studioProjectId,
          request: request as CreateStudioSkillRunRequest,
          origin: {
            requestedVia: requestedVia as RunRequestOrigin["requestedVia"],
            ...(conversationId == null ? {} : { conversationId }),
          },
        });
        const detail = await studio.projects.detail(studioProjectId);
        const first = detail?.runs[0];
        if (first === undefined) throw new Error("the project has no run to copy");
        return derived(first.id, {
          id: randomUUID(),
          kind: "skill",
          tool: "studio.run_skill",
          toolLabel: input.skill.name,
          skill: { name: input.skill.name, version: input.skill.version ?? null },
          status: "queued",
          requestedVia: requestedVia ?? "mcp",
          conversationId: conversationId ?? null,
        });
      },
    },
    scripts: {
      async createText(projectId, request, actor, options) {
        calls.text.push({ projectId, role: request.role, actor });
        return studio.scripts.createText(projectId, request, actor, options);
      },
    },
    library: {
      async toLibrary(artifactId, request) {
        calls.library.push({ artifactId, request });
        if (libraryItem === null) throw new Error("set libraryItem first");
        return libraryItem;
      },
    },
    capacity: {
      snapshot() {
        calls.capacity.push("snapshot");
        return CAPACITY;
      },
    },
  };
}

let testDb: TestDb;
let server: McpTestServer;
let flowUrl: URL;
let userId: string;
let writer: Client;
let reader: Client;
let pendingWriter: Client;
let workspaceId: string;
const clients: Client[] = [];

beforeAll(async () => {
  testDb = await createTestDb();
  server = await startMcpTestServer(testDb.db, [
    (app, deps) =>
      registerMcpRoutes(app, deps, {
        path: FLOW_PATH,
        tools: createMcpTools(deps, fakeServices(deps)),
      }),
  ]);
  flowUrl = new URL(FLOW_PATH, server.origin);
  userId = (await insertUser(testDb.db)).id;
  const writeSecret = (await issueToken(server.deps, userId, ["mcp:read", "mcp:write"])).secret;
  writer = await connectClient(flowUrl, writeSecret);
  pendingWriter = await connectClient(server.url, writeSecret);
  reader = await connectClient(
    flowUrl,
    (await issueToken(server.deps, userId, ["mcp:read"])).secret,
  );
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: `flow-${randomUUID().slice(0, 8)}`, name: "Flow", createdBy: userId })
    .returning();
  if (workspace === undefined) throw new Error("workspace was not inserted");
  workspaceId = workspace.id;
});

afterAll(async () => {
  for (const client of [writer, reader, pendingWriter, ...clients]) {
    await client?.close();
  }
  await server?.close();
  await testDb?.drop();
});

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

const SCOPES: TokenScope[] = ["mcp:read", "mcp:write"];

/** A Chat session's job token: a running `producer.chat` job of a conversation. */
async function chatClient() {
  const [conversation] = await testDb.db
    .insert(conversations)
    .values({ workspaceId, createdBy: userId })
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
      createdBy: userId,
    })
    .returning();
  if (job === undefined) throw new Error("job was not inserted");
  const generated = generatePrefixedToken("job");
  await testDb.db.insert(apiTokens).values({
    userId,
    kind: "job",
    name: `job ${job.id}`,
    tokenHash: generated.hash,
    prefix: generated.prefix,
    scopes: SCOPES,
    workspaceId,
    jobId: job.id,
  });
  const client = await connectClient(flowUrl, generated.secret);
  clients.push(client);
  return { client, conversationId: conversation.id };
}

/** Any other job's token, such as a tool run's or a skill run's session. */
async function sessionClient() {
  const { secret } = await issueJobToken(testDb.db, { userId, workspaceId, scopes: SCOPES });
  const client = await connectClient(flowUrl, secret);
  clients.push(client);
  return client;
}

async function projectWithRun() {
  const created = StudioCreateProjectOutputSchema.parse(
    ok(
      await call(writer, "studio.create_project", {
        workspaceId,
        title: `Flow ${randomUUID().slice(0, 6)}`,
        sourceUrl: LINK,
      }),
    ),
  );
  if (created.source === null) throw new Error("no source");
  const { run } = StudioRunToolOutputSchema.parse(
    ok(
      await call(writer, "studio.run_tool", {
        studioProjectId: created.project.id,
        tool: "cm.analyze",
        sourceId: created.source.id,
      }),
    ),
  );
  return { project: created.project, source: created.source, run };
}

describe("phase 2 studio tools over mcp", () => {
  it("lists the new tools with their contracts", async () => {
    const { tools } = await reader.listTools();
    for (const name of [
      "studio.review_run",
      "studio.run_skill",
      "studio.send_to_library",
      "device.capacity",
    ] as const) {
      const tool = tools.find((candidate) => candidate.name === name);
      expect(tool?.description, name).toBe(studioTools[name].description);
      expect(tool?.annotations?.readOnlyHint).toBe(studioTools[name].scope === "mcp:read");
    }
  });

  it("passes clientRequestId and followUps on and answers reused", async () => {
    const { project, source } = await projectWithRun();
    const clientRequestId = randomUUID();
    // Other args than the project's first run, which would otherwise be answered as reused.
    const args = {
      studioProjectId: project.id,
      tool: "cm.analyze",
      args: { noOcr: true },
      sourceId: source.id,
      clientRequestId,
      followUps: ["review"],
    };
    const first = StudioRunToolOutputSchema.parse(ok(await call(writer, "studio.run_tool", args)));
    const second = await call(writer, "studio.run_tool", args);
    const again = StudioRunToolOutputSchema.parse(ok(second));
    expect(first.reused).toBe(false);
    expect(again).toMatchObject({ reused: true, run: { id: first.run.id } });
    expect(textOf(second)).toMatch(/^Already queued or running: Run /);
    expect(calls.createRun.at(-1)).toEqual({
      clientRequestId,
      followUps: ["review"],
      requestedVia: "mcp",
    });

    // A follow-up review starts a session: a session's own token may not ask for one.
    const session = await sessionClient();
    failed(
      await call(session, "studio.run_tool", { ...args, clientRequestId: randomUUID() }),
      "forbidden",
    );
    ok(
      await call(session, "studio.run_tool", {
        studioProjectId: project.id,
        tool: "cm.analyze",
        sourceId: source.id,
      }),
    );
  });

  it("queues the eye review as the person, or for the Chat it was asked in", async () => {
    const { run } = await projectWithRun();
    const review = StudioRunOutputSchema.parse(
      ok(await call(writer, "studio.review_run", { runId: run.id })),
    ).run;
    expect(review).toMatchObject({ kind: "review", parentRunId: run.id });
    expect(calls.review.at(-1)).toMatchObject({
      runId: run.id,
      actor: { kind: "token", userId, jobId: null },
      origin: { requestedVia: "mcp" },
    });

    const chat = await chatClient();
    const result = await call(chat.client, "studio.review_run", { runId: run.id });
    ok(result);
    expect(textOf(result)).toContain("waits for Mac mini, which is offline");
    expect(calls.review.at(-1)?.origin).toEqual({
      requestedVia: "chat",
      conversationId: chat.conversationId,
    });

    failed(await call(reader, "studio.review_run", { runId: run.id }), "forbidden");
    failed(await call(await sessionClient(), "studio.review_run", { runId: run.id }), "forbidden");
    failed(await call(writer, "studio.review_run", { runId: randomUUID() }), "not_found");
  });

  it("runs a text stage's skill, from a person or a Chat", async () => {
    const { project } = await projectWithRun();
    const contextArtifactIds = [randomUUID()];
    const run = StudioRunOutputSchema.parse(
      ok(
        await call(writer, "studio.run_skill", {
          studioProjectId: project.id,
          stage: "script",
          skill: { name: "build-ladder", version: 7 },
          instruction: "Make the hook a question.",
          contextArtifactIds,
        }),
      ),
    ).run;
    expect(run).toMatchObject({ kind: "skill", skill: { name: "build-ladder", version: 7 } });
    expect(calls.skill.at(-1)).toEqual({
      projectId: project.id,
      request: {
        purpose: "stage",
        stage: "script",
        skill: { name: "build-ladder", version: 7 },
        instruction: "Make the hook a question.",
        contextArtifactIds,
      },
      origin: { requestedVia: "mcp" },
    });

    const chat = await chatClient();
    ok(
      await call(chat.client, "studio.run_skill", {
        studioProjectId: project.id,
        stage: "script",
        skill: { name: "build-ladder" },
      }),
    );
    expect(calls.skill.at(-1)?.origin).toEqual({
      requestedVia: "chat",
      conversationId: chat.conversationId,
    });

    const args = { studioProjectId: project.id, stage: "script", skill: { name: "build-ladder" } };
    failed(await call(reader, "studio.run_skill", args), "forbidden");
    failed(await call(await sessionClient(), "studio.run_skill", args), "forbidden");
  });

  it("sends an artifact to the Library for people only and schedules nothing", async () => {
    const created = ContentCreateIdeaOutputSchema.parse(
      ok(
        await call(writer, "content.create_idea", {
          workspaceId,
          title: "Tunnel boring",
          pitch: "Why the machine turns",
        }),
      ),
    );
    libraryItem = ContentGetOutputSchema.parse(
      ok(await call(reader, "content.get", { itemId: created.itemId })),
    ).item;
    const { project } = await projectWithRun();
    const { artifact } = StudioAddArtifactOutputSchema.parse(
      ok(
        await call(writer, "studio.add_artifact", {
          studioProjectId: project.id,
          kind: "document",
          role: "notes.cut",
          title: "Cut",
          text: "A stand-in artifact.",
        }),
      ),
    );
    const args = { artifactId: artifact.id, format: "reel", title: "Tunnel boring" };
    const result = await call(writer, "studio.send_to_library", args);
    expect(StudioSendToLibraryOutputSchema.parse(ok(result)).item.id).toBe(created.itemId);
    expect(textOf(result)).toContain("Nothing is scheduled");
    expect(calls.library.at(-1)).toEqual({
      artifactId: artifact.id,
      request: { format: "reel", title: "Tunnel boring" },
    });

    const before = calls.library.length;
    failed(await call((await chatClient()).client, "studio.send_to_library", args), "forbidden");
    failed(await call(reader, "studio.send_to_library", args), "forbidden");
    expect(calls.library).toHaveLength(before);
  });

  it("answers the caller's device capacity to read tokens and job tokens", async () => {
    const result = await call(reader, "device.capacity", {});
    expect(DevicesCapacitySchema.parse(ok(result))).toEqual(CAPACITY);
    expect(calls.capacity.at(-1)).toBe("snapshot");
    expect(textOf(result)).toContain("2 studio Macs:");
    expect(textOf(result)).toContain("Mac mini");
    expect(textOf(result)).toContain('running "cm analyze"');
    expect(textOf(result)).toContain("MacBook Pro");
    expect(textOf(result)).toContain("Queued: 3 tool.");
    ok(await call(await sessionClient(), "device.capacity", {}));
  });

  it("lets a Chat session add script versions and notes as text only", async () => {
    const { project, run } = await projectWithRun();
    const chat = await chatClient();
    const base = { studioProjectId: project.id, kind: "document", title: "Script v4" };
    const script = StudioAddArtifactOutputSchema.parse(
      ok(
        await call(chat.client, "studio.add_artifact", {
          ...base,
          role: "script.draft",
          text: "If you dig…",
        }),
      ),
    ).artifact as StudioArtifact;
    expect(script).toMatchObject({ role: "script.draft", studioProjectId: project.id });
    expect(calls.text.at(-1)).toMatchObject({ projectId: project.id, role: "script.draft" });
    ok(
      await call(chat.client, "studio.add_artifact", {
        ...base,
        role: "notes.hook",
        text: "A question.",
      }),
    );

    const count = calls.text.length;
    failed(
      await call(chat.client, "studio.add_artifact", {
        ...base,
        role: "analysis.workflow",
        text: "x",
      }),
      "forbidden",
    );
    failed(
      await call(chat.client, "studio.add_artifact", {
        ...base,
        role: "script.draft",
        text: "x",
        runId: run.id,
      }),
      "forbidden",
    );
    failed(
      await call(chat.client, "studio.add_artifact", {
        ...base,
        kind: "video",
        role: "notes.cut",
        upload: { filename: "cut.mp4", mime: "video/mp4", bytes: 10, sha256: "a".repeat(64) },
      }),
      "forbidden",
    );
    expect(calls.text).toHaveLength(count);
  });

  it("describes a run's device, wait, attempt and warnings in get_run", async () => {
    const { run } = await projectWithRun();
    const detail = StudioGetRunOutputSchema.parse(
      ok(await call(reader, "studio.get_run", { runId: run.id })),
    );
    // No studio Mac is connected to the test server, so the queued run waits for one.
    expect(detail.run).toMatchObject({
      device: null,
      wait: { reason: "no_agent" },
      attempt: 1,
      warnings: [],
    });

    const line = describeRun({
      ...run,
      status: "succeeded",
      summary: "14 shots.",
      device: { id: randomUUID(), name: "Mac mini", online: true },
      attempt: 2,
      warnings: [{ code: "stems_failed", message: "Demucs crashed." }],
    });
    expect(line).toBe(
      `Run ${run.id} (cm.analyze) is succeeded on Mac mini, attempt 2: 14 shots. (1 warning: stems_failed)`,
    );
    const waiting = describeRun({ ...run, wait: { reason: "busy", ahead: 2 } });
    expect(waiting).toBe(
      `Run ${run.id} (cm.analyze) is queued (every studio Mac is busy, 2 ahead of it)`,
    );
    expect(describeWait({ reason: "backoff", retryAt: "2026-12-04T14:32:00.000Z" })).toBe(
      "tries again at 2026-12-04T14:32:00.000Z",
    );
    expect(describeWait({ reason: "no_agent" })).toBe("no studio Mac is online");
  });

  it("serves the app's own services on the default server", async () => {
    const { run } = await projectWithRun();
    // A queued analysis cannot be checked by eye yet.
    failed(await call(pendingWriter, "studio.review_run", { runId: run.id }), "validation_failed");
    // No studio Mac is connected to the test server.
    const capacity = DevicesCapacitySchema.parse(
      ok(await call(pendingWriter, "device.capacity", {})),
    );
    expect(capacity.devices).toEqual([]);
  });
});
