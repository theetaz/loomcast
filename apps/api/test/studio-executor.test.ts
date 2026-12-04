import { BRIDGE_TIMINGS, type LiveEvent } from "@loomcast/contracts";
import { jobs, messages, studioProjects, studioRuns, studioSources } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq, ne } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEventBus } from "../src/lib/bus";
import { systemClock } from "../src/lib/clock";
import { createLogger } from "../src/lib/logger";
import { createUnconfiguredStorage } from "../src/lib/storage/unconfigured";
import { createAssetsService } from "../src/modules/assets/service";
import { createDispatcher } from "../src/modules/jobs/dispatcher";
import { createJobHooks, subscribeJobStatusHooks } from "../src/modules/jobs/handlers";
import { createJobLifecycle } from "../src/modules/jobs/lifecycle";
import { createJobsService } from "../src/modules/jobs/service";
import type { StudioActor } from "../src/modules/studio/actor";
import { createRunExecutor, runJobKey } from "../src/modules/studio/executor";
import { createStudioService } from "../src/modules/studio/service";
import {
  createConversation,
  type Fixtures,
  pairDevice,
  seedWorkspace,
  type TestDevice,
} from "./bridge-support";

const LINK = "https://www.instagram.com/reel/DAbc123/";

let testDb: TestDb;
let fixtures: Fixtures;
let device: TestDevice;
const bus = createEventBus(createLogger({ level: "silent" }));
const published: LiveEvent[] = [];

function setup() {
  const { db } = testDb;
  const logger = createLogger({ level: "silent" });
  const clock = systemClock;
  const assets = createAssetsService({
    db,
    bus,
    clock,
    logger,
    storage: createUnconfiguredStorage(),
    config: { assetVerifyMaxBytes: 1024 },
  });
  const hooks = createJobHooks({ db, bus, clock, logger, assets });
  const jobsService = createJobsService({ db, bus });
  const lifecycle = createJobLifecycle({ db, bus, clock: systemClock, hooks });
  const runExecutor = createRunExecutor({ db, bus, clock: systemClock, hooks, jobs: jobsService });
  const studio = createStudioService({ db, bus, clock, logger, assets, runExecutor });
  const dispatcher = createDispatcher({
    db,
    bus,
    clock: systemClock,
    logger: createLogger({ level: "silent" }),
    lifecycle,
    sessions: () => [],
  });
  return { hooks, lifecycle, studio, dispatcher };
}

let env: ReturnType<typeof setup>;

beforeAll(async () => {
  testDb = await createTestDb();
  fixtures = await seedWorkspace(testDb.db);
  device = await pairDevice(testDb.db, fixtures.userId);
  env = setup();
  subscribeJobStatusHooks(bus, env.hooks);
  for (const type of [
    "studio.run.updated",
    "studio.project.updated",
    "studio.source.changed",
  ] as const) {
    bus.subscribe(type, (event) => {
      published.push(event as LiveEvent);
    });
  }
});

afterAll(async () => {
  await testDb.drop();
});

const actor = (): StudioActor => ({ kind: "user", userId: fixtures.userId });

async function projectWithLink() {
  const { project, sourceId } = await env.studio.projects.create(
    fixtures.workspaceId,
    { title: "How a hole becomes a tunnel", source: { url: LINK } },
    actor(),
  );
  if (sourceId === null) throw new Error("no source");
  return { project, sourceId };
}

async function runRow(id: string) {
  const [row] = await testDb.db.select().from(studioRuns).where(eq(studioRuns.id, id));
  if (row === undefined) throw new Error("no run");
  return row;
}

/** Hands the run's job to the test device and starts it, as the bridge does. */
async function start(jobId: string) {
  // Only this test's job may be claimed.
  await testDb.db
    .update(jobs)
    .set({ cancelRequestedAt: new Date() })
    .where(and(eq(jobs.status, "queued"), ne(jobs.id, jobId)));
  const claimed = await env.dispatcher.claim({
    deviceId: device.deviceId,
    jobTypes: ["tool.run"],
    credits: { producer: 0, render: 0, tool: 1 },
  });
  expect(claimed.map(({ job }) => job.id)).toEqual([jobId]);
  await env.lifecycle.accept(device.deviceId, jobId, BRIDGE_TIMINGS.leaseMs);
}

describe("tool runs as jobs", () => {
  it("queues one tool.run job per run, keyed by the run id", async () => {
    const { project, sourceId } = await projectWithLink();
    const run = await env.studio.runs.create(
      { studioProjectId: project.id, tool: "cm.analyze", args: { noStems: true }, sourceId },
      actor(),
    );
    expect(run).toMatchObject({ status: "queued", executor: "agent", stage: "research" });
    expect(run.jobId).not.toBeNull();
    const [job] = await testDb.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, run.jobId ?? ""));
    expect(job).toMatchObject({
      type: "tool.run",
      status: "queued",
      idempotencyKey: runJobKey(run.id),
      workspaceId: fixtures.workspaceId,
      createdBy: fixtures.userId,
      payload: {
        workspaceId: fixtures.workspaceId,
        studioProjectId: project.id,
        runId: run.id,
        tool: "cm.analyze",
        args: { noStems: true },
        // Stored normalised.
        target: { kind: "url", url: "https://instagram.com/reel/DAbc123/" },
      },
    });

    // Enqueueing the same run again gives the same job.
    const runExecutor = createRunExecutor({
      db: testDb.db,
      bus,
      clock: systemClock,
      jobs: createJobsService({ db: testDb.db, bus }),
    });
    const again = await testDb.db.transaction((tx) =>
      runExecutor.enqueue(tx, { ...job, ...run, requestedByUser: fixtures.userId } as never, {
        kind: "url",
        url: "https://instagram.com/reel/DAbc123/",
      }),
    );
    expect(again.jobId).toBe(run.jobId);
    await env.studio.runs.cancel(run.id, actor());
  });

  it("follows the job: running, progress, success, source facts and the chat event", async () => {
    const { project, sourceId } = await projectWithLink();
    const conversationId = await createConversation(testDb.db, fixtures);
    const run = await env.studio.runs.create(
      {
        studioProjectId: project.id,
        tool: "cm.analyze",
        sourceId,
        requestedVia: "chat",
        conversationId,
      },
      actor(),
    );
    const jobId = run.jobId ?? "";
    await start(jobId);
    await vi.waitFor(async () => {
      expect(await runRow(run.id)).toMatchObject({ status: "running", deviceId: device.deviceId });
    });

    published.length = 0;
    await env.lifecycle.recordEvent(
      device.deviceId,
      { jobId, seq: 1, kind: "status", data: { state: "transcribe", progress: 0.25 } },
      BRIDGE_TIMINGS.leaseMs,
    );
    expect((await runRow(run.id)).progress).toEqual({ phase: "transcribe", fraction: 0.25 });
    await vi.waitFor(() =>
      expect(published.map((event) => event.type)).toContain("studio.run.updated"),
    );

    await env.lifecycle.complete(device.deviceId, jobId, {
      summary: "cm analyze finished: 14 shots, 71 s.",
      data: { shots: 14, durationMs: 71_000, cmItem: "library/instagram/x/DAbc123", other: 1 },
      artifactIds: [],
      cmVersion: "0.9.0",
    });
    const done = await runRow(run.id);
    expect(done).toMatchObject({
      status: "succeeded",
      summary: "cm analyze finished: 14 shots, 71 s.",
      progress: null,
      deviceId: device.deviceId,
    });
    expect(done.finishedAt).not.toBeNull();
    expect(done.data).toMatchObject({ shots: 14, other: 1 });
    const [source] = await testDb.db
      .select()
      .from(studioSources)
      .where(eq(studioSources.id, sourceId));
    expect(source?.facts).toEqual({
      shots: 14,
      durationMs: 71_000,
      cmItem: "library/instagram/x/DAbc123",
    });
    const events = await testDb.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.role, "event")));
    expect(events.map((row) => row.content.text)).toEqual([
      "cm analyze finished: 14 shots, 71 s. Open the project.",
    ]);
    await vi.waitFor(() => {
      const types = published.map((event) => event.type);
      expect(types).toContain("studio.project.updated");
      expect(types).toContain("studio.source.changed");
    });

    // A late status hook never moves a finished run.
    await env.hooks["tool.run"]?.onStatusChanged?.({
      id: jobId,
      type: "tool.run",
      status: "failed",
      workspaceId: fixtures.workspaceId,
      conversationId: null,
      claimedByDevice: device.deviceId,
      attempt: 1,
      maxAttempts: 2,
      error: { code: "interrupted", message: "late", retryable: true },
      createdAt: new Date().toISOString(),
      dispatchedAt: null,
      startedAt: null,
      finishedAt: null,
      cancelRequestedAt: null,
    });
    expect((await runRow(run.id)).status).toBe("succeeded");
  });

  it("copies the job's error when it fails", async () => {
    const { project, sourceId } = await projectWithLink();
    const run = await env.studio.runs.create(
      { studioProjectId: project.id, tool: "cm.download", sourceId },
      actor(),
    );
    const jobId = run.jobId ?? "";
    await start(jobId);
    const error = {
      code: "login_required",
      message: "The post needs a login. Run it on the Mac and record it.",
      retryable: false,
    };
    await env.lifecycle.fail(device.deviceId, jobId, error);
    await vi.waitFor(async () => {
      expect(await runRow(run.id)).toMatchObject({ status: "failed", error });
    });
    expect((await runRow(run.id)).finishedAt).not.toBeNull();
  });

  it("cancels a queued run through its job", async () => {
    const { project, sourceId } = await projectWithLink();
    const run = await env.studio.runs.create(
      { studioProjectId: project.id, tool: "cm.decode", args: { maxFrames: 12 }, sourceId },
      actor(),
    );
    await env.studio.runs.cancel(run.id, actor());
    const [job] = await testDb.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, run.jobId ?? ""));
    expect(job?.status).toBe("cancelled");
    await vi.waitFor(async () => {
      expect(await runRow(run.id)).toMatchObject({
        status: "cancelled",
        error: { code: "cancelled" },
      });
    });
  });

  it("puts a run back in the queue when its job is requeued", async () => {
    const { project, sourceId } = await projectWithLink();
    const run = await env.studio.runs.create(
      { studioProjectId: project.id, tool: "cm.analyze", sourceId },
      actor(),
    );
    const jobId = run.jobId ?? "";
    await start(jobId);
    await vi.waitFor(async () => expect((await runRow(run.id)).status).toBe("running"));
    await testDb.db
      .update(jobs)
      .set({ leaseExpiresAt: new Date(Date.now() - 1_000) })
      .where(eq(jobs.id, jobId));
    await env.lifecycle.expireLeases();
    await vi.waitFor(async () => {
      expect(await runRow(run.id)).toMatchObject({ status: "queued", progress: null, attempt: 2 });
    });
    await env.studio.runs.cancel(run.id, actor());
  });

  it("refuses arguments of another tool and a run on an archived project", async () => {
    const { project, sourceId } = await projectWithLink();
    await expect(
      env.studio.runs.create(
        { studioProjectId: project.id, tool: "cm.download", args: { noOcr: true }, sourceId },
        actor(),
      ),
    ).rejects.toMatchObject({ status: 400, code: "validation_failed" });
    await testDb.db
      .update(studioProjects)
      .set({ status: "archived", archivedAt: new Date() })
      .where(eq(studioProjects.id, project.id));
    await expect(
      env.studio.runs.create(
        { studioProjectId: project.id, tool: "cm.analyze", sourceId },
        actor(),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
});
