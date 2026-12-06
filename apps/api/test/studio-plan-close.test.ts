import { randomUUID } from "node:crypto";
import type { JobError, StudioPlan, StudioPlanStepInput } from "@loomcast/contracts";
import { conversations, jobs, messages, studioProjects, workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BusEvent } from "../src/lib/bus";
import { createProducerChatHooks } from "../src/modules/jobs/handlers";
import { toJobSummary } from "../src/modules/jobs/service";
import { createStudioService, type StudioService } from "../src/modules/studio";
import {
  closeUnfinishedPlan,
  PLAN_END_BLOCK,
  planEndMessage,
  planTurnEnd,
} from "../src/modules/studio/plans";
import { createTestApp, insertUser, type TestApp } from "./support";

let testDb: TestDb;
let t: TestApp;
let userId: string;
let workspaceId: string;
let studio: StudioService;
const published: BusEvent[] = [];

beforeAll(async () => {
  testDb = await createTestDb();
  t = createTestApp(testDb.db);
  t.bus.subscribe("studio.project.updated", (event) => void published.push(event));
  t.bus.subscribe("conversation.message.created", (event) => void published.push(event));
  userId = (await insertUser(testDb.db)).id;
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: `close-${randomUUID().slice(0, 8)}`, name: "Close", createdBy: userId })
    .returning();
  if (workspace === undefined) throw new Error("workspace was not inserted");
  workspaceId = workspace.id;
  studio = createStudioService({ ...t.deps, assets: {} as never });
});

afterAll(async () => {
  await testDb?.drop();
});

const STEPS: StudioPlanStepInput[] = [
  { id: "voice", title: "Record the voice", stage: "voice" },
  { id: "world", title: "Build the world", dependsOn: ["voice"] },
  { id: "story", title: "Stage the story", dependsOn: ["world"] },
  { id: "preview", title: "Render the preview", dependsOn: ["story"] },
];

/** A project with its conversation, a running chat turn and a plan of that turn part-way done. */
async function projectMidTurn(title: string) {
  const [conversation] = await testDb.db
    .insert(conversations)
    .values({ workspaceId, title, createdBy: userId })
    .returning();
  if (conversation === undefined) throw new Error("conversation was not inserted");
  const [project] = await testDb.db
    .insert(studioProjects)
    .values({
      workspaceId,
      title,
      pipeline: [],
      createdVia: "ui",
      createdBy: userId,
      conversationId: conversation.id,
    })
    .returning();
  if (project === undefined) throw new Error("project was not inserted");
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
  await studio.plans.set(project.id, { goal: "First 20 s", jobId: job.id, steps: STEPS });
  await studio.plans.updateStep(project.id, { stepId: "voice", status: "done", summary: "ok" });
  await studio.plans.updateStep(project.id, { stepId: "world", status: "running" });
  return { project, conversation, job };
}

/** The job as it ends: its row updated and its summary, as `job.updated` carries it. */
async function endJob(jobId: string, status: "failed" | "cancelled", error: JobError) {
  const [row] = await testDb.db
    .update(jobs)
    .set({ status, error, finishedAt: new Date() })
    .where(eq(jobs.id, jobId))
    .returning();
  if (row === undefined) throw new Error("job was not updated");
  return toJobSummary(row);
}

async function planOf(projectId: string): Promise<StudioPlan | null> {
  return studio.plans.get(projectId);
}

async function eventsIn(conversationId: string) {
  return testDb.db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.role, "event")));
}

describe("closing a plan its chat turn left behind", () => {
  it("fails the running step, cancels the queued ones and tells the conversation", async () => {
    const { project, conversation, job } = await projectMidTurn("Timed out turn");
    published.length = 0;
    const hooks = createProducerChatHooks({ db: testDb.db, bus: t.bus, clock: t.clock });
    const summary = await endJob(job.id, "failed", {
      code: "timeout",
      message: "The job ran longer than its limit",
      retryable: false,
    });
    await hooks.onStatusChanged?.(summary);

    const plan = await planOf(project.id);
    expect(plan?.status).toBe("failed");
    expect(plan?.steps.map((step) => [step.id, step.status])).toEqual([
      ["voice", "done"],
      ["world", "failed"],
      ["story", "cancelled"],
      ["preview", "cancelled"],
    ]);
    expect(plan?.steps[0]?.summary).toBe("ok");
    expect(plan?.steps[1]?.summary).toBe("Stopped: the chat turn ended (timeout)");
    expect(plan?.steps.slice(1).every((step) => step.finishedAt !== null)).toBe(true);

    const [event] = await eventsIn(conversation.id);
    expect(event?.jobId).toBe(job.id);
    expect(event?.content.text).toBe(
      'The chat turn ended (timeout) before the plan finished. Done: "Record the voice". Not finished: "Build the world", "Stage the story", "Render the preview". Ask the agent to continue and it picks up from the unfinished steps.',
    );
    expect(event?.content.blocks).toEqual([
      {
        type: PLAN_END_BLOCK,
        studioProjectId: project.id,
        jobId: job.id,
        status: "failed",
        unfinishedStepIds: ["world", "story", "preview"],
      },
    ]);
    expect(published.map((e) => e.type)).toEqual(
      expect.arrayContaining(["studio.project.updated", "conversation.message.created"]),
    );

    // Running again (a repeated job.updated) changes nothing and adds no second message.
    await hooks.onStatusChanged?.(summary);
    expect(await eventsIn(conversation.id)).toHaveLength(1);
    expect((await planOf(project.id))?.updatedAt).toBe(plan?.updatedAt);
  });

  it("closes the plan through the app's job status hooks when a turn is cancelled", async () => {
    const { project, conversation, job } = await projectMidTurn("Cancelled turn");
    const summary = await endJob(job.id, "cancelled", {
      code: "cancelled",
      message: "The job was cancelled.",
      retryable: false,
    });
    t.bus.publish({ type: "job.updated", payload: { job: summary } });
    await expect.poll(async () => (await planOf(project.id))?.status).toBe("cancelled");
    const plan = await planOf(project.id);
    expect(plan?.steps[1]).toMatchObject({
      status: "failed",
      summary: "Stopped: the chat turn ended (cancelled)",
    });
    await expect.poll(async () => (await eventsIn(conversation.id)).length).toBe(1);
  });

  it("leaves alone a plan of another turn, a finished plan and a turn that is still running", async () => {
    const { project, conversation, job } = await projectMidTurn("Other turn");
    const hooks = createProducerChatHooks({ db: testDb.db, bus: t.bus, clock: t.clock });
    const before = await planOf(project.id);
    // The job is still running.
    const [running] = await testDb.db.select().from(jobs).where(eq(jobs.id, job.id));
    if (running === undefined) throw new Error("no job");
    await hooks.onStatusChanged?.(toJobSummary(running));
    // Another chat turn of the workspace failed.
    await hooks.onStatusChanged?.({
      ...toJobSummary(running),
      id: randomUUID(),
      status: "failed",
      error: { code: "interrupted", message: "Lost", retryable: true },
    });
    expect(await planOf(project.id)).toEqual(before);
    expect(await eventsIn(conversation.id)).toHaveLength(0);

    // A plan that already ended is not reopened or changed.
    await studio.plans.stop(project.id, {});
    const stopped = await planOf(project.id);
    const summary = await endJob(job.id, "failed", {
      code: "interrupted",
      message: "Lost",
      retryable: true,
    });
    await hooks.onStatusChanged?.(summary);
    expect(await planOf(project.id)).toEqual(stopped);
    expect(await eventsIn(conversation.id)).toHaveLength(0);
  });
});

describe("plan closing rules", () => {
  const now = "2026-12-06T10:00:00.000Z";
  const step = (id: string, status: StudioPlan["steps"][number]["status"]) => ({
    id,
    title: id,
    stage: null,
    kind: null,
    model: null,
    dependsOn: [],
    status,
    summary: null,
    runId: null,
    artifactIds: [],
    cancelRequested: false,
    startedAt: null,
    finishedAt: null,
  });
  const plan: StudioPlan = {
    goal: "g",
    messageId: null,
    jobId: randomUUID(),
    status: "active",
    steps: [
      step("a", "done"),
      step("b", "running"),
      step("c", "waiting_review"),
      step("d", "queued"),
      step("e", "skipped"),
    ],
    createdAt: now,
    updatedAt: now,
  };

  it("ends every unfinished step and keeps the finished ones", () => {
    const closed = closeUnfinishedPlan(plan, { status: "failed", reason: "interrupted" }, now);
    expect(closed.status).toBe("failed");
    expect(closed.steps.map((s) => s.status)).toEqual([
      "done",
      "failed",
      "failed",
      "cancelled",
      "skipped",
    ]);
    expect(closed.steps[2]?.summary).toBe("Stopped: the chat turn ended (interrupted)");
    expect(closed.steps[3]?.summary).toBeNull();
  });

  it("names the reason of each way a turn ends", () => {
    expect(planTurnEnd({ status: "failed", error: null })).toEqual({
      status: "failed",
      reason: "failed",
    });
    expect(
      planTurnEnd({ status: "failed", error: { code: "timeout", message: "x", retryable: false } }),
    ).toEqual({ status: "failed", reason: "timeout" });
    expect(planTurnEnd({ status: "cancelled", error: null })).toEqual({
      status: "cancelled",
      reason: "cancelled",
    });
    expect(planTurnEnd({ status: "succeeded", error: null })).toBeNull();
    expect(planTurnEnd({ status: "running", error: null })).toBeNull();
  });

  it("says when no step was done", () => {
    const fresh = { ...plan, steps: [step("a", "queued")] };
    const content = planEndMessage("p", "j", fresh, { status: "cancelled", reason: "cancelled" });
    expect(content.text).toContain("No step was done.");
    expect(content.text).toContain('Not finished: "a".');
  });
});
