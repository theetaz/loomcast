import { randomUUID } from "node:crypto";
import {
  ConversationSchema,
  cursorPageSchema,
  type LiveEvent,
  MessageSchema,
  PostMessageResponseSchema,
  StudioProjectSchema,
} from "@loomcast/contracts";
import { jobs, studioArtifacts, studioProjects, workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projectConversationLine } from "../src/modules/conversations";
import { createTestApp, insertUser, login, send, type TestApp } from "./support";

const MessagePageSchema = cursorPageSchema(MessageSchema);

let testDb: TestDb;
let t: TestApp;
let cookie: string;
let userId: string;
let workspaceId: string;
let live: LiveEvent[];

beforeAll(async () => {
  testDb = await createTestDb();
  t = createTestApp(testDb.db);
  live = [];
  t.bus.subscribeLive((event) => {
    live.push(event);
  });
  const user = await insertUser(testDb.db);
  userId = user.id;
  ({ cookie } = await login(t.app, user.email));
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: `chat-${randomUUID().slice(0, 8)}`, name: "Chat", createdBy: userId })
    .returning();
  if (workspace === undefined) throw new Error("workspace was not inserted");
  workspaceId = workspace.id;
});

afterAll(async () => {
  await testDb.drop();
});

async function newProject(title = "How a hole becomes a tunnel") {
  const response = await send(t.app, "POST", `/api/workspaces/${workspaceId}/studio/projects`, {
    cookie,
    body: { title },
  });
  expect(response.status).toBe(201);
  return StudioProjectSchema.parse(await response.json());
}

async function pin(studioProjectId: string, title: string, role: string, pinned = true) {
  await testDb.db.insert(studioArtifacts).values({
    studioProjectId,
    workspaceId,
    kind: "document",
    role,
    title,
    text: "…",
    origin: "user",
    pinned,
  });
}

function open(studioProjectId: string) {
  return send(t.app, "POST", `/api/studio/projects/${studioProjectId}/conversation`, { cookie });
}

describe("a studio project's conversation", () => {
  it("is started on first open with a line naming the project and its pins", async () => {
    const project = await newProject();
    await pin(project.id, "Script v3", "script.final");
    await pin(project.id, "Workflow", "analysis.workflow");
    await pin(project.id, "Transcript", "decode.transcript", false);

    live.length = 0;
    const first = await open(project.id);
    expect(first.status).toBe(200);
    const conversation = ConversationSchema.parse(await first.json());
    expect(conversation).toMatchObject({
      workspaceId,
      title: "How a hole becomes a tunnel",
      createdBy: userId,
    });
    expect(conversation.lastMessageAt).not.toBeNull();

    const [row] = await testDb.db
      .select({ conversationId: studioProjects.conversationId })
      .from(studioProjects)
      .where(eq(studioProjects.id, project.id));
    expect(row?.conversationId).toBe(conversation.id);

    const page = await send(t.app, "GET", `/api/conversations/${conversation.id}/messages`, {
      cookie,
    });
    const { items } = MessagePageSchema.parse(await page.json());
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      role: "system",
      authorUserId: null,
      content: {
        text: 'Chat about the studio project "How a hole becomes a tunnel". Pinned: "Script v3" (script.final), "Workflow" (analysis.workflow).',
        blocks: [{ type: "studio_project", studioProjectId: project.id }],
      },
    });

    const types = live.map((event) => event.type);
    expect(types).toContain("conversation.message.created");
    const updated = live.find((event) => event.type === "studio.project.updated");
    expect(updated?.payload).toMatchObject({
      project: { id: project.id, conversationId: conversation.id },
    });

    // Opened again, by anyone: the same conversation and no second line.
    const again = await open(project.id);
    expect(ConversationSchema.parse(await again.json()).id).toBe(conversation.id);
    const after = MessagePageSchema.parse(
      await (
        await send(t.app, "GET", `/api/conversations/${conversation.id}/messages`, { cookie })
      ).json(),
    );
    expect(after.items).toHaveLength(1);
  });

  it("keeps the stage a message is about and sends it with the chat job", async () => {
    const project = await newProject("Stage chat");
    const conversation = ConversationSchema.parse(await (await open(project.id)).json());
    const post = (body: Record<string, unknown>) =>
      send(t.app, "POST", `/api/conversations/${conversation.id}/messages`, { cookie, body });

    const about = await post({
      text: "Tighten the facts",
      clientMessageId: randomUUID(),
      stage: "research",
    });
    expect(about.status).toBe(201);
    const posted = PostMessageResponseSchema.parse(await about.json());
    expect(posted.message.content).toEqual({
      text: "Tighten the facts",
      blocks: [{ type: "studio_stage", stage: "research" }],
    });
    const [job] = await testDb.db.select().from(jobs).where(eq(jobs.id, posted.job.id));
    expect(job?.payload).toMatchObject({ studioProjectId: project.id, stage: "research" });

    const plain = PostMessageResponseSchema.parse(
      await (await post({ text: "And the hook?", clientMessageId: randomUUID() })).json(),
    );
    expect(plain.message.content).toEqual({ text: "And the hook?" });
    const [plainJob] = await testDb.db.select().from(jobs).where(eq(jobs.id, plain.job.id));
    expect(plainJob?.payload).not.toHaveProperty("stage");

    expect((await post({ text: "x", clientMessageId: randomUUID(), stage: "edit" })).status).toBe(
      400,
    );
  });

  it("ignores a stage on a conversation outside a project", async () => {
    const created = await send(t.app, "POST", `/api/workspaces/${workspaceId}/conversations`, {
      cookie,
      body: { title: "Loose" },
    });
    const conversation = ConversationSchema.parse(await created.json());
    const response = await send(t.app, "POST", `/api/conversations/${conversation.id}/messages`, {
      cookie,
      body: { text: "hi", clientMessageId: randomUUID(), stage: "script" },
    });
    const posted = PostMessageResponseSchema.parse(await response.json());
    expect(posted.message.content).toEqual({ text: "hi" });
    const [job] = await testDb.db.select().from(jobs).where(eq(jobs.id, posted.job.id));
    expect(job?.payload).not.toHaveProperty("stage");
  });

  it("makes one conversation when two first opens race", async () => {
    const project = await newProject("Race");
    const responses = await Promise.all([open(project.id), open(project.id), open(project.id)]);
    const ids = await Promise.all(
      responses.map(async (response) => ConversationSchema.parse(await response.json()).id),
    );
    expect(new Set(ids).size).toBe(1);
  });

  it("answers 404 for unknown projects and 409 for a new one on an archived project", async () => {
    for (const id of [randomUUID(), "not-an-id"]) {
      expect((await open(id)).status).toBe(404);
    }
    const opened = await newProject("Opened then archived");
    const conversation = ConversationSchema.parse(await (await open(opened.id)).json());
    const archive = (id: string) =>
      send(t.app, "POST", `/api/studio/projects/${id}/archive`, { cookie });
    expect((await archive(opened.id)).status).toBe(200);
    const kept = await open(opened.id);
    expect(kept.status).toBe(200);
    expect(ConversationSchema.parse(await kept.json()).id).toBe(conversation.id);

    const never = await newProject("Archived before chat");
    expect((await archive(never.id)).status).toBe(200);
    expect((await open(never.id)).status).toBe(409);
  });

  it("needs a session", async () => {
    const project = await newProject("Private");
    const response = await send(t.app, "POST", `/api/studio/projects/${project.id}/conversation`);
    expect(response.status).toBe(401);
  });

  it("names at most ten pins and says when nothing is pinned", () => {
    const project = { id: randomUUID(), title: "Pins" };
    expect(projectConversationLine(project, []).text).toBe(
      'Chat about the studio project "Pins". Nothing is pinned yet.',
    );
    const pins = Array.from({ length: 12 }, (_, index) => ({
      id: randomUUID(),
      role: "notes.x",
      title: `Note ${index + 1}`,
    }));
    const line = projectConversationLine(project, pins);
    expect(line.text).toContain('"Note 10" (notes.x) and 2 more.');
    expect(line.blocks?.[0]).toMatchObject({ pinnedArtifactIds: pins.map((pin) => pin.id) });
  });
});
