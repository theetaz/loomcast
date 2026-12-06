import { randomUUID } from "node:crypto";
import {
  type LiveEvent,
  StudioAddArtifactOutputSchema,
  StudioCreateProjectOutputSchema,
  StudioPostMessageOutputSchema,
  StudioReadChatOutputSchema,
  StudioRecordRunOutputSchema,
  StudioRequestReviewOutputSchema,
} from "@loomcast/contracts";
import { apiTokens, conversations, jobs, studioProjects, workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatePrefixedToken } from "../src/lib/crypto";
import { connectClient, issueToken, type McpTestServer, startMcpTestServer } from "./mcp-support";
import { insertUser } from "./support";

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

let testDb: TestDb;
let server: McpTestServer;
let userId: string;
let writer: Client;
let workspaceId: string;
const clients: Client[] = [];

beforeAll(async () => {
  testDb = await createTestDb();
  server = await startMcpTestServer(testDb.db);
  const user = await insertUser(testDb.db);
  userId = user.id;
  writer = await connectClient(
    server.url,
    (await issueToken(server.deps, userId, ["mcp:read", "mcp:write"])).secret,
  );
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: `chat-${randomUUID().slice(0, 8)}`, name: "Chat", createdBy: userId })
    .returning();
  if (workspace === undefined) throw new Error("workspace was not inserted");
  workspaceId = workspace.id;
});

afterAll(async () => {
  for (const client of [writer, ...clients]) await client?.close();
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

async function newProject(title = "How an escalator works") {
  const project = StudioCreateProjectOutputSchema.parse(
    ok(
      await call(writer, "studio.create_project", {
        workspaceId,
        title,
        localPath: `brands/test/content/${randomUUID().slice(0, 8)}`,
      }),
    ),
  ).project;
  // The recipe a skill would set; the test has no published skills.
  await testDb.db
    .update(studioProjects)
    .set({ recipe: { name: "toon-bench-reel", version: null } })
    .where(eq(studioProjects.id, project.id));
  return project;
}

/** A running chat turn in `conversationId` with its job token, as the bridge mints one. */
async function chatTokenIn(conversationId: string | null, type = "producer.chat") {
  const [job] = await testDb.db
    .insert(jobs)
    .values({
      type: type as "producer.chat",
      status: "running",
      workspaceId,
      conversationId,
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
    scopes: ["mcp:read", "mcp:write"],
    workspaceId,
    jobId: job.id,
  });
  const client = await connectClient(server.url, generated.secret);
  clients.push(client);
  return client;
}

/** The project's conversation, started the way the first MCP post starts it. */
async function conversationOf(projectId: string): Promise<string> {
  ok(await call(writer, "studio.post_message", { studioProjectId: projectId, text: "Hello" }));
  const [row] = await testDb.db
    .select({ conversationId: studioProjects.conversationId })
    .from(studioProjects)
    .where(eq(studioProjects.id, projectId));
  if (row?.conversationId == null) throw new Error("no conversation");
  return row.conversationId;
}

describe("studio.post_message and studio.read_chat", () => {
  it("records a message without a turn, starting the conversation, and the web hears it", async () => {
    const project = await newProject();
    const heard: LiveEvent[] = [];
    const stop = server.deps.bus.subscribe("conversation.message.created", (event) => {
      heard.push(event);
    });
    try {
      const posted = StudioPostMessageOutputSchema.parse(
        ok(
          await call(writer, "studio.post_message", {
            studioProjectId: project.id,
            text: "Rendered the storyboard frames locally.",
            stage: "visuals",
            client: "MacBook Pro",
          }),
        ),
      );
      expect(posted.job).toBeNull();
      expect(posted.message).toMatchObject({ role: "user", authorUserId: userId, jobId: null });
      const turns = await testDb.db
        .select()
        .from(jobs)
        .where(eq(jobs.conversationId, posted.conversationId));
      expect(turns).toEqual([]);
      expect(
        heard.some(
          (event) =>
            event.type === "conversation.message.created" &&
            event.payload.message.id === posted.message.id,
        ),
      ).toBe(true);

      const read = StudioReadChatOutputSchema.parse(
        ok(await call(writer, "studio.read_chat", { studioProjectId: project.id })),
      );
      expect(read.conversationId).toBe(posted.conversationId);
      // The first message is the line that starts every project conversation.
      expect(read.messages.map((message) => message.kind)).toEqual(["system", "user"]);
      expect(read.messages[1]).toMatchObject({
        id: posted.message.id,
        stage: "visuals",
        source: { via: "mcp", client: "MacBook Pro" },
        text: "Rendered the storyboard frames locally.",
      });
      expect(read.cursor).toBe(posted.message.id);

      const after = StudioReadChatOutputSchema.parse(
        ok(
          await call(writer, "studio.read_chat", {
            studioProjectId: project.id,
            after: read.cursor,
          }),
        ),
      );
      expect(after.messages).toEqual([]);
      expect(after.cursor).toBe(read.cursor);
    } finally {
      stop();
    }
  });

  it("starts a turn with runAgent, sending the project's folder, skill and stage", async () => {
    const project = await newProject("Escalator, terminal");
    const posted = StudioPostMessageOutputSchema.parse(
      ok(
        await call(writer, "studio.post_message", {
          studioProjectId: project.id,
          text: "Where are we?",
          stage: "script",
          runAgent: true,
          via: "terminal",
          client: "studio-agent chat on test-mac",
        }),
      ),
    );
    expect(posted.job).toMatchObject({ type: "producer.chat", status: "queued" });
    const [job] = await testDb.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, posted.job?.id ?? ""));
    expect(job?.payload).toMatchObject({
      conversationId: posted.conversationId,
      studioProjectId: project.id,
      stage: "script",
      text: "Where are we?",
      studioProject: {
        title: "Escalator, terminal",
        localPath: project.localPath,
        skill: "toon-bench-reel",
      },
    });

    const read = StudioReadChatOutputSchema.parse(
      ok(
        await call(writer, "studio.read_chat", {
          studioProjectId: project.id,
          jobId: posted.job?.id,
        }),
      ),
    );
    expect(read.job).toMatchObject({ id: posted.job?.id, status: "queued" });
    expect(read.messages.at(-1)?.source).toEqual({
      via: "terminal",
      client: "studio-agent chat on test-mac",
    });
  });

  it("answers a repeated clientMessageId with the stored message", async () => {
    const project = await newProject("Repeat");
    const clientMessageId = randomUUID();
    const first = StudioPostMessageOutputSchema.parse(
      ok(
        await call(writer, "studio.post_message", {
          studioProjectId: project.id,
          text: "Once",
          clientMessageId,
        }),
      ),
    );
    const again = StudioPostMessageOutputSchema.parse(
      ok(
        await call(writer, "studio.post_message", {
          studioProjectId: project.id,
          text: "Once",
          clientMessageId,
        }),
      ),
    );
    expect(again.message.id).toBe(first.message.id);
  });

  it("refuses job tokens for posting and other projects' chats", async () => {
    const project = await newProject("Own chat");
    const other = await newProject("Other chat");
    const conversationId = await conversationOf(project.id);
    await conversationOf(other.id);
    const session = await chatTokenIn(conversationId);
    failed(
      await call(session, "studio.post_message", { studioProjectId: project.id, text: "x" }),
      "forbidden",
    );
    ok(await call(session, "studio.read_chat", { studioProjectId: project.id }));
    failed(await call(session, "studio.read_chat", { studioProjectId: other.id }), "forbidden");
  });
});

describe("a project Chat session's job token", () => {
  it("reviews, records runs and adds any output of its own project only", async () => {
    const project = await newProject("Powers");
    const other = await newProject("Not mine");
    const conversationId = await conversationOf(project.id);
    const session = await chatTokenIn(conversationId);

    const recorded = StudioRecordRunOutputSchema.parse(
      ok(
        await call(session, "studio.record_run", {
          studioProjectId: project.id,
          tool: "cm.analyze",
          stage: "visuals",
          status: "succeeded",
        }),
      ),
    );
    const frame = StudioAddArtifactOutputSchema.parse(
      ok(
        await call(session, "studio.add_artifact", {
          studioProjectId: project.id,
          runId: recorded.run.id,
          kind: "data",
          role: "visuals.shotlist",
          stage: "visuals",
          title: "Shot list",
          text: "{}",
        }),
      ),
    ).artifact;
    expect(frame).toMatchObject({ role: "visuals.shotlist", runId: recorded.run.id });

    const review = StudioRequestReviewOutputSchema.parse(
      ok(
        await call(session, "studio.request_review", {
          studioProjectId: project.id,
          stage: "visuals",
          summary: "Shot list ready.",
          artifactIds: [frame.id],
        }),
      ),
    ).review;
    expect(review).toMatchObject({ stage: "visuals", state: "requested" });
    ok(await call(session, "studio.get_review", { studioProjectId: project.id, stage: "visuals" }));
    ok(
      await call(session, "studio.update_project", {
        studioProjectId: project.id,
        brief: "Escalators, step by step.",
      }),
    );

    // Another project is out of reach.
    for (const [name, args] of [
      ["studio.record_run", { studioProjectId: other.id, tool: "cm.analyze", status: "running" }],
      ["studio.request_review", { studioProjectId: other.id, stage: "script", summary: "x" }],
      ["studio.get_review", { studioProjectId: other.id, stage: "script" }],
      ["studio.update_project", { studioProjectId: other.id, brief: "x" }],
    ] as const) {
      failed(await call(session, name, args), "forbidden");
    }
    // Outside its own project a Chat session still adds only script versions and notes.
    failed(
      await call(session, "studio.add_artifact", {
        studioProjectId: other.id,
        kind: "data",
        role: "visuals.shotlist",
        title: "Shot list",
        text: "{}",
      }),
      "forbidden",
    );
  });

  it("is refused in a workspace conversation and for other job types", async () => {
    const project = await newProject("Elsewhere");
    const [conversation] = await testDb.db
      .insert(conversations)
      .values({ workspaceId, createdBy: userId, title: "Workspace chat" })
      .returning();
    const workspaceChat = await chatTokenIn(conversation?.id ?? null);
    const skillRun = await chatTokenIn(null, "studio.run_skill");
    for (const client of [workspaceChat, skillRun]) {
      failed(
        await call(client, "studio.request_review", {
          studioProjectId: project.id,
          stage: "script",
          summary: "x",
        }),
        "forbidden",
      );
      failed(
        await call(client, "studio.record_run", {
          studioProjectId: project.id,
          tool: "cm.analyze",
          status: "running",
        }),
        "forbidden",
      );
      failed(await call(client, "studio.read_chat", { studioProjectId: project.id }), "forbidden");
    }
    failed(
      await call(workspaceChat, "studio.add_artifact", {
        studioProjectId: project.id,
        kind: "data",
        role: "visuals.shotlist",
        title: "Shot list",
        text: "{}",
      }),
      "forbidden",
    );
  });
});
