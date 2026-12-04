import { randomUUID } from "node:crypto";
import {
  ConversationSchema,
  cursorPageSchema,
  type Message,
  MessageSchema,
  type SkillDraftSummary,
  StudioProjectSchema,
  type StudioRun,
  StudioRunDetailSchema,
} from "@loomcast/contracts";
import { skillDrafts, studioRuns, workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type ConversationEvents,
  createConversationEvents,
  draftEndMessage,
  runEndMessage,
} from "../src/modules/conversations";
import { createTestApp, insertUser, login, send, type TestApp } from "./support";

const MessagePageSchema = cursorPageSchema(MessageSchema);

let testDb: TestDb;
let t: TestApp;
let cookie: string;
let userId: string;
let workspaceId: string;
let studioProjectId: string;
let events: ConversationEvents;

beforeAll(async () => {
  testDb = await createTestDb();
  t = createTestApp(testDb.db);
  events = createConversationEvents({ db: testDb.db, bus: t.bus });
  const user = await insertUser(testDb.db);
  userId = user.id;
  ({ cookie } = await login(t.app, user.email));
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: `events-${randomUUID().slice(0, 8)}`, name: "Events", createdBy: userId })
    .returning();
  if (workspace === undefined) throw new Error("workspace was not inserted");
  workspaceId = workspace.id;
  const response = await send(t.app, "POST", `/api/workspaces/${workspaceId}/studio/projects`, {
    cookie,
    body: { title: "Hole ladder" },
  });
  studioProjectId = StudioProjectSchema.parse(await response.json()).id;
});

afterAll(async () => {
  await testDb.drop();
});

async function newConversation() {
  const response = await send(t.app, "POST", `/api/workspaces/${workspaceId}/conversations`, {
    cookie,
    body: {},
  });
  return ConversationSchema.parse(await response.json()).id;
}

async function messagesOf(conversationId: string): Promise<Message[]> {
  const response = await send(t.app, "GET", `/api/conversations/${conversationId}/messages`, {
    cookie,
  });
  return MessagePageSchema.parse(await response.json()).items;
}

/** A skill run row asked for in `conversationId`, read back as the API maps it. */
async function skillRun(conversationId: string | null, skillDraftId: string | null = null) {
  const [row] = await testDb.db
    .insert(studioRuns)
    .values({
      studioProjectId,
      workspaceId,
      kind: "skill",
      tool: "studio.run_skill",
      skill: { name: "build-ladder", version: 7 },
      executor: "agent",
      requestedVia: conversationId === null ? "ui" : "chat",
      conversationId,
      skillDraftId,
    })
    .returning();
  if (row === undefined) throw new Error("run was not inserted");
  const response = await send(t.app, "GET", `/api/studio/runs/${row.id}`, { cookie });
  return StudioRunDetailSchema.parse(await response.json()).run;
}

/** The run as phase 2 maps it: a skill run that ended on a named Mac. */
function ended(run: StudioRun, patch: Partial<StudioRun>): StudioRun {
  return {
    ...run,
    kind: "skill",
    skill: { name: "build-ladder", version: 7 },
    device: { id: randomUUID(), name: "Mac mini", online: true },
    ...patch,
  };
}

function summaryOf(draftId: string, runId: string, patch: Partial<SkillDraftSummary> = {}) {
  return {
    id: draftId,
    workspaceId,
    studioProjectId,
    name: "events-hole-ladder-style",
    kind: "skill",
    status: "ready",
    basedOn: null,
    sourceArtifactIds: [],
    runId,
    publishedSkill: null,
    createdBy: { kind: "user", userId, label: "Test User" },
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    fileCount: 4,
    bytes: 14_000,
    ...patch,
  } satisfies SkillDraftSummary;
}

describe("conversation events for session runs", () => {
  it("tells the Chat once when a skill run it asked for ends", async () => {
    const conversationId = await newConversation();
    const run = await skillRun(conversationId);
    await events.runUpdated(ended(run, { status: "running" }));
    expect(await messagesOf(conversationId)).toEqual([]);

    const done = ended(run, { status: "succeeded", summary: "Wrote Script v4." });
    await Promise.all([events.runUpdated(done), events.runUpdated(done)]);
    await events.runUpdated(done);
    const items = await messagesOf(conversationId);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      role: "event",
      content: {
        text: "build-ladder v7 finished on Mac mini: Wrote Script v4. Open the project.",
        blocks: [{ type: "studio_run_end", runId: run.id, status: "succeeded", kind: "skill" }],
      },
    });
  });

  it("says why a run failed and stays quiet for runs not asked for in Chat", async () => {
    const conversationId = await newConversation();
    const run = await skillRun(conversationId);
    await events.runUpdated(
      ended(run, {
        kind: "review",
        skill: null,
        status: "failed",
        error: {
          code: "analysis_missing",
          message: "Mac mini no longer has this analysis.",
          retryable: false,
        },
      }),
    );
    expect((await messagesOf(conversationId))[0]?.content.text).toBe(
      "The eye review failed on Mac mini: Mac mini no longer has this analysis. Open the project.",
    );

    const quiet = await skillRun(null);
    await events.runUpdated(ended(quiet, { status: "succeeded" }));
    // Tool runs are announced by their job hook, not here.
    const tool = await skillRun(conversationId);
    await events.runUpdated(ended(tool, { kind: "tool", skill: null, status: "succeeded" }));
    expect(await messagesOf(conversationId)).toHaveLength(1);
  });

  it("announces a draft's author run as the draft", async () => {
    const conversationId = await newConversation();
    const [draft] = await testDb.db
      .insert(skillDrafts)
      .values({ workspaceId, studioProjectId, name: `events-style-${randomUUID().slice(0, 6)}` })
      .returning();
    if (draft === undefined) throw new Error("draft was not inserted");
    const run = await skillRun(conversationId, draft.id);

    // The run's own end says nothing: the draft speaks for it.
    await events.runUpdated(ended(run, { status: "succeeded", summary: "Drafted." }));
    expect(await messagesOf(conversationId)).toEqual([]);

    await events.draftUpdated(summaryOf(draft.id, run.id, { status: "drafting" }));
    await events.draftUpdated(summaryOf(draft.id, run.id));
    // A later save keeps it ready: no second message for the same author run.
    await events.draftUpdated(summaryOf(draft.id, run.id));
    const items = await messagesOf(conversationId);
    expect(items).toHaveLength(1);
    expect(items[0]?.content).toMatchObject({
      text: "The skill draft events-hole-ladder-style is ready to review (4 files). A person publishes it from the draft page. Open the draft.",
      blocks: [{ type: "skill_draft_end", draftId: draft.id, runId: run.id, status: "ready" }],
    });

    // Ask for changes: a new author run, a new message.
    const revise = await skillRun(conversationId, draft.id);
    await events.draftUpdated(summaryOf(draft.id, revise.id, { status: "failed" }));
    expect((await messagesOf(conversationId)).at(-1)?.content.text).toBe(
      "The skill draft events-hole-ladder-style could not be written. Open the draft.",
    );
  });

  it("is subscribed to the bus by the conversations module", async () => {
    const conversationId = await newConversation();
    const run = await skillRun(conversationId);
    const created = new Promise<Message>((resolve) => {
      const off = t.bus.subscribe("conversation.message.created", (event) => {
        if (event.payload.message.conversationId !== conversationId) return;
        off();
        resolve(event.payload.message);
      });
    });
    t.bus.publish({
      type: "studio.run.updated",
      payload: { run: ended(run, { status: "cancelled" }) },
    });
    expect((await created).content.text).toBe("build-ladder v7 was cancelled. Open the project.");
  });

  it("words its messages from the run and the draft", () => {
    const base = {
      id: randomUUID(),
      studioProjectId,
      kind: "skill",
      skill: { name: "reels-scripting", version: null },
      device: null,
      warnings: [{ code: "output_skipped", message: "x" }],
      status: "succeeded",
      summary: "  Wrote\n a script  ",
      error: null,
      toolLabel: "Run skill",
    } as unknown as StudioRun;
    expect(runEndMessage(base)?.text).toBe(
      "reels-scripting finished: Wrote a script. 1 warning. Open the project.",
    );
    expect(runEndMessage({ ...base, status: "running" })).toBeNull();
    expect(runEndMessage({ ...base, summary: "x".repeat(400) })?.text).toContain("…");
    expect(
      draftEndMessage(summaryOf(randomUUID(), randomUUID(), { status: "published" }), null),
    ).toBeNull();
  });
});
