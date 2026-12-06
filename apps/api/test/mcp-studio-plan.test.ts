import { randomUUID } from "node:crypto";
import {
  StudioAddArtifactOutputSchema,
  StudioApproveFromChatOutputSchema,
  StudioCreateProjectOutputSchema,
  StudioPlanOutputSchema,
  StudioPostMessageOutputSchema,
  StudioReadChatOutputSchema,
  StudioRecordRunOutputSchema,
  StudioRequestReviewOutputSchema,
} from "@loomcast/contracts";
import { apiTokens, jobs, messages, studioProjects, workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatePrefixedToken } from "../src/lib/crypto";
import { chatApprovalProblem, normalizeQuote } from "../src/modules/mcp/tools";
import { createStudioService } from "../src/modules/studio";
import { connectClient, issueToken, type McpTestServer, startMcpTestServer } from "./mcp-support";
import { insertUser } from "./support";

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

let testDb: TestDb;
let server: McpTestServer;
let userId: string;
let otherUserId: string;
let writer: Client;
let workspaceId: string;
const clients: Client[] = [];

beforeAll(async () => {
  testDb = await createTestDb();
  server = await startMcpTestServer(testDb.db);
  userId = (await insertUser(testDb.db)).id;
  otherUserId = (await insertUser(testDb.db)).id;
  writer = await connectClient(
    server.url,
    (await issueToken(server.deps, userId, ["mcp:read", "mcp:write"])).secret,
  );
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: `plan-${randomUUID().slice(0, 8)}`, name: "Plan", createdBy: userId })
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

async function newProject(title: string) {
  return StudioCreateProjectOutputSchema.parse(
    ok(
      await call(writer, "studio.create_project", {
        workspaceId,
        title,
        localPath: `brands/test/content/${randomUUID().slice(0, 8)}`,
      }),
    ),
  ).project;
}

/** Posts the owner's message (recorded only) and answers its id and the project's conversation. */
async function ownerSays(projectId: string, text: string, model?: string) {
  const posted = StudioPostMessageOutputSchema.parse(
    ok(
      await call(writer, "studio.post_message", {
        studioProjectId: projectId,
        text,
        ...(model === undefined ? {} : { model }),
      }),
    ),
  );
  return { messageId: posted.message.id, conversationId: posted.conversationId, posted };
}

/** A running chat turn for `messageId` in `conversationId`, with its job token. */
async function turnToken(conversationId: string, messageId: string, user = userId) {
  const [job] = await testDb.db
    .insert(jobs)
    .values({
      type: "producer.chat",
      status: "running",
      workspaceId,
      conversationId,
      payload: { messageId },
      createdBy: user,
    })
    .returning();
  if (job === undefined) throw new Error("job was not inserted");
  const generated = generatePrefixedToken("job");
  await testDb.db.insert(apiTokens).values({
    userId: user,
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
  return { client, jobId: job.id };
}

const plan = (output: unknown) => {
  const parsed = StudioPlanOutputSchema.parse(output).plan;
  if (parsed === null) throw new Error("no plan");
  return parsed;
};

describe("studio plans", () => {
  it("sets, tracks and settles the project chat's plan, live, with models", async () => {
    const project = await newProject("Planned reel");
    const { messageId, conversationId } = await ownerSays(
      project.id,
      "Using Fable 5.2 write the script, and with Codex build the scene",
    );
    const { client: session, jobId } = await turnToken(conversationId, messageId);
    const heard: string[] = [];
    const stop = server.deps.bus.subscribe("studio.project.updated", (event) => {
      if (event.payload.project.id === project.id) {
        heard.push(event.payload.project.plan?.status ?? "none");
      }
    });
    try {
      const set = plan(
        ok(
          await call(session, "studio.set_plan", {
            studioProjectId: project.id,
            goal: "Script and scene",
            messageId,
            steps: [
              { id: "script", title: "Write the script", stage: "script", model: "fable-5.2" },
              { id: "scene", title: "Build the scene", stage: "visuals", model: "codex" },
              { id: "report", title: "Report", dependsOn: ["script", "scene"] },
            ],
          }),
        ),
      );
      expect(set).toMatchObject({ status: "active", jobId, messageId });
      expect(set.steps.map((step) => step.status)).toEqual(["queued", "queued", "queued"]);

      const run = StudioRecordRunOutputSchema.parse(
        ok(
          await call(session, "studio.record_run", {
            studioProjectId: project.id,
            tool: "agent.delegate",
            stage: "script",
            status: "succeeded",
            summary: "Fable 5.2 wrote the script",
            model: "fable-5.2",
          }),
        ),
      ).run;
      expect(run.model).toBe("fable-5.2");
      const artifact = StudioAddArtifactOutputSchema.parse(
        ok(
          await call(session, "studio.add_artifact", {
            studioProjectId: project.id,
            runId: run.id,
            kind: "document",
            role: "script.draft",
            title: "Script",
            text: "A script.",
          }),
        ),
      ).artifact;
      // An output of the run inherits its model.
      expect(artifact.model).toBe("fable-5.2");

      const running = plan(
        ok(
          await call(session, "studio.update_plan_step", {
            studioProjectId: project.id,
            stepId: "script",
            status: "running",
          }),
        ),
      );
      expect(running.steps[0]?.startedAt).not.toBeNull();
      const done = plan(
        ok(
          await call(session, "studio.update_plan_step", {
            studioProjectId: project.id,
            stepId: "script",
            status: "done",
            summary: "Script written",
            runId: run.id,
            artifactIds: [artifact.id],
          }),
        ),
      );
      expect(done.steps[0]).toMatchObject({
        status: "done",
        runId: run.id,
        artifactIds: [artifact.id],
      });
      for (const stepId of ["scene", "report"]) {
        ok(
          await call(session, "studio.update_plan_step", {
            studioProjectId: project.id,
            stepId,
            status: stepId === "scene" ? "done" : "skipped",
          }),
        );
      }
      const settled = plan(
        ok(await call(session, "studio.get_plan", { studioProjectId: project.id })),
      );
      expect(settled.status).toBe("done");
      expect(heard).toContain("active");
      expect(heard.at(-1)).toBe("done");

      failed(
        await call(session, "studio.update_plan_step", {
          studioProjectId: project.id,
          stepId: "nope",
          status: "done",
        }),
        "not_found",
      );
    } finally {
      stop();
    }
  });

  it("refuses invalid steps and other projects", async () => {
    const project = await newProject("Mine");
    const other = await newProject("Not mine");
    const { messageId, conversationId } = await ownerSays(project.id, "Plan it");
    await ownerSays(other.id, "Other");
    const { client: session } = await turnToken(conversationId, messageId);
    const cyclic = await call(session, "studio.set_plan", {
      studioProjectId: project.id,
      goal: "Loop",
      steps: [
        { id: "a", title: "A", dependsOn: ["b"] },
        { id: "b", title: "B", dependsOn: ["a"] },
      ],
    });
    expect(cyclic.isError).toBe(true);
    for (const [name, args] of [
      [
        "studio.set_plan",
        { studioProjectId: other.id, goal: "x", steps: [{ id: "a", title: "A" }] },
      ],
      ["studio.update_plan_step", { studioProjectId: other.id, stepId: "a", status: "done" }],
      ["studio.get_plan", { studioProjectId: other.id }],
    ] as const) {
      failed(await call(session, name, args), "forbidden");
    }
    failed(
      await call(session, "studio.update_plan_step", {
        studioProjectId: project.id,
        stepId: "a",
        status: "done",
      }),
      "no_plan",
    );
  });

  it("stops one step or the whole plan from the web app", async () => {
    const project = await newProject("Stoppable");
    const { messageId, conversationId } = await ownerSays(project.id, "Do two things");
    const { client: session, jobId } = await turnToken(conversationId, messageId);
    ok(
      await call(session, "studio.set_plan", {
        studioProjectId: project.id,
        goal: "Two things",
        steps: [
          { id: "one", title: "One" },
          { id: "two", title: "Two" },
          { id: "three", title: "Three", dependsOn: ["two"] },
        ],
      }),
    );
    ok(
      await call(session, "studio.update_plan_step", {
        studioProjectId: project.id,
        stepId: "one",
        status: "running",
      }),
    );
    const cancelled: string[] = [];
    // The plans service the web route uses, with a job canceller that records what it was asked.
    const studio = createStudioService({
      ...server.deps,
      assets: {} as never,
      cancelJob: async (id) => {
        cancelled.push(id);
      },
    });
    const oneStopped = await studio.plans.stop(project.id, { stepId: "one" });
    expect(oneStopped.steps[0]).toMatchObject({ status: "running", cancelRequested: true });
    // The worker reports back after the stop: the step stays stopped.
    const after = plan(
      ok(
        await call(session, "studio.update_plan_step", {
          studioProjectId: project.id,
          stepId: "one",
          status: "running",
        }),
      ),
    );
    expect(after.steps[0]?.status).toBe("cancelled");

    const whole = await studio.plans.stop(project.id, {});
    expect(whole.status).toBe("cancelled");
    expect(whole.steps.map((step) => step.status)).toEqual(["cancelled", "cancelled", "cancelled"]);
    expect(cancelled).toEqual([jobId]);
  });
});

describe("studio.approve_from_chat", () => {
  async function gate(projectTitle: string, text: string) {
    const project = await newProject(projectTitle);
    const { messageId, conversationId } = await ownerSays(project.id, text);
    const { client: session } = await turnToken(conversationId, messageId);
    StudioRequestReviewOutputSchema.parse(
      ok(
        await call(session, "studio.request_review", {
          studioProjectId: project.id,
          stage: "script",
          summary: "Script ready.",
        }),
      ),
    );
    return { project, messageId, conversationId, session };
  }

  it("approves the open gate on the owner's quoted words", async () => {
    const { project, messageId, session } = await gate(
      "Approved in chat",
      "Using Fable 5.2 create the script and then create the voice",
    );
    const review = StudioApproveFromChatOutputSchema.parse(
      ok(
        await call(session, "studio.approve_from_chat", {
          studioProjectId: project.id,
          stage: "script",
          messageId,
          quote: "create the script and  then create the VOICE",
        }),
      ),
    ).review;
    expect(review).toMatchObject({
      state: "approved",
      decisionNote: "Approved in chat: create the script and  then create the VOICE",
    });
    expect(review.decidedBy?.userId ?? review.decidedBy).toBeTruthy();
    // Nothing open is left to approve.
    failed(
      await call(session, "studio.approve_from_chat", {
        studioProjectId: project.id,
        stage: "script",
        messageId,
        quote: "create the script",
      }),
      "no_open_review",
    );
  });

  it("refuses a missing quote, another project, another message and someone else's", async () => {
    const { project, messageId, conversationId, session } = await gate(
      "Refusals",
      "Write the script and then the voice",
    );
    const other = await newProject("Other gate");
    const otherMessage = await ownerSays(other.id, "Write the script and then the voice");

    failed(
      await call(session, "studio.approve_from_chat", {
        studioProjectId: project.id,
        stage: "script",
        messageId,
        quote: "and then render it",
      }),
      "invalid_input",
    );
    failed(
      await call(session, "studio.approve_from_chat", {
        studioProjectId: other.id,
        stage: "script",
        messageId: otherMessage.messageId,
        quote: "the script and then the voice",
      }),
      "forbidden",
    );
    // A message of another project's chat.
    failed(
      await call(session, "studio.approve_from_chat", {
        studioProjectId: project.id,
        stage: "script",
        messageId: otherMessage.messageId,
        quote: "the script and then the voice",
      }),
      "not_found",
    );
    // An earlier message of the same chat is not the one that started this turn.
    const later = await ownerSays(project.id, "Write the script and then the voice again");
    failed(
      await call(session, "studio.approve_from_chat", {
        studioProjectId: project.id,
        stage: "script",
        messageId: later.messageId,
        quote: "the script and then the voice",
      }),
      "forbidden",
    );
    // The studio agent's own reply cannot approve anything.
    const [reply] = await testDb.db
      .insert(messages)
      .values({
        conversationId,
        role: "assistant",
        authorUserId: null,
        content: { text: "I will write the script and then the voice" },
      })
      .returning();
    const { client: replyTurn } = await turnToken(conversationId, reply?.id ?? "");
    failed(
      await call(replyTurn, "studio.approve_from_chat", {
        studioProjectId: project.id,
        stage: "script",
        messageId: reply?.id,
        quote: "the script and then the voice",
      }),
      "forbidden",
    );
    // A turn of another user cannot approve on the owner's message.
    const { client: stranger } = await turnToken(conversationId, messageId, otherUserId);
    failed(
      await call(stranger, "studio.approve_from_chat", {
        studioProjectId: project.id,
        stage: "script",
        messageId,
        quote: "the script and then the voice",
      }),
      "forbidden",
    );
    const [still] = await testDb.db
      .select({ plan: studioProjects.plan })
      .from(studioProjects)
      .where(eq(studioProjects.id, project.id));
    expect(still).toBeDefined();
  });

  it("matches quotes loosely on case, spacing and quote marks only", () => {
    expect(normalizeQuote("Create  the ‘script’\nthen")).toBe("create the 'script' then");
    const base = {
      projectConversationId: "c",
      callerUserId: "u",
      turnMessageId: "m",
      messageId: "m",
      quote: "the script then the voice",
    };
    const message = { conversationId: "c", role: "user", authorUserId: "u", text: "" };
    expect(
      chatApprovalProblem({
        ...base,
        message: { ...message, text: "Write the script then the voice" },
      }),
    ).toBeNull();
    expect(chatApprovalProblem({ ...base, message: null })?.code).toBe("not_found");
    expect(
      chatApprovalProblem({ ...base, message: { ...message, text: "the script, then the voice" } })
        ?.code,
    ).toBe("invalid_input");
    expect(
      chatApprovalProblem({
        ...base,
        message: { ...message, authorUserId: "x", text: "the script then the voice" },
      })?.code,
    ).toBe("forbidden");
  });
});

describe("the model on a chat message", () => {
  it("is kept on the message, read back and sent with the turn", async () => {
    const project = await newProject("Model chips");
    const posted = StudioPostMessageOutputSchema.parse(
      ok(
        await call(writer, "studio.post_message", {
          studioProjectId: project.id,
          text: "Tweak the hook",
          model: "opus-5.5",
          runAgent: true,
        }),
      ),
    );
    expect(posted.message.content.blocks).toContainEqual({ type: "chat_model", model: "opus-5.5" });
    const [job] = await testDb.db
      .select({ payload: jobs.payload })
      .from(jobs)
      .where(eq(jobs.id, posted.job?.id ?? ""));
    expect((job?.payload as { model?: string } | undefined)?.model).toBe("opus-5.5");
    const read = StudioReadChatOutputSchema.parse(
      ok(await call(writer, "studio.read_chat", { studioProjectId: project.id })),
    );
    expect(read.messages.at(-1)?.model).toBe("opus-5.5");
  });
});
