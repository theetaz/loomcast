import { BRIDGE_TIMINGS, type JobError } from "@loomcast/contracts";
import { jobs, studioRuns } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq, like, ne } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEventBus } from "../src/lib/bus";
import { createLogger } from "../src/lib/logger";
import { createUnconfiguredStorage } from "../src/lib/storage/unconfigured";
import { createAssetsService } from "../src/modules/assets/service";
import { createDispatcher } from "../src/modules/jobs/dispatcher";
import { createJobHooks, subscribeJobStatusHooks } from "../src/modules/jobs/handlers";
import { createJobLifecycle } from "../src/modules/jobs/lifecycle";
import { createJobsService } from "../src/modules/jobs/service";
import type { StudioActor } from "../src/modules/studio/actor";
import { createRunExecutor } from "../src/modules/studio/executor";
import { runAttemptJobKey } from "../src/modules/studio/retries";
import { createStudioService } from "../src/modules/studio/service";
import { type Fixtures, pairDevice, seedWorkspace, type TestDevice } from "./bridge-support";
import { createTestClock } from "./support";

const MINUTE = 60_000;

let testDb: TestDb;
let fixtures: Fixtures;
let device: TestDevice;
let links = 0;
const bus = createEventBus(createLogger({ level: "silent" }));
const clock = createTestClock(new Date("2026-12-04T12:00:00.000Z"));

function setup() {
  const { db } = testDb;
  const logger = createLogger({ level: "silent" });
  const assets = createAssetsService({
    db,
    bus,
    clock,
    logger,
    storage: createUnconfiguredStorage(),
    config: { assetVerifyMaxBytes: 1024 },
  });
  const hooks = createJobHooks({ db, bus, clock, logger, assets });
  const jobsService = createJobsService({ db, bus, clock });
  const lifecycle = createJobLifecycle({ db, bus, clock, hooks });
  const runExecutor = createRunExecutor({ db, bus, clock, hooks, jobs: jobsService });
  const studio = createStudioService({
    db,
    bus,
    clock,
    logger,
    assets,
    runExecutor,
    jobs: jobsService,
  });
  const dispatcher = createDispatcher({ db, bus, clock, logger, lifecycle, sessions: () => [] });
  return { hooks, lifecycle, studio, dispatcher };
}

let env: ReturnType<typeof setup>;

beforeAll(async () => {
  testDb = await createTestDb();
  fixtures = await seedWorkspace(testDb.db);
  device = await pairDevice(testDb.db, fixtures.userId);
  env = setup();
  subscribeJobStatusHooks(bus, env.hooks);
});

afterAll(async () => {
  await testDb.drop();
});

const actor = (): StudioActor => ({ kind: "user", userId: fixtures.userId });

async function queuedAnalysis() {
  links += 1;
  const { project, sourceId } = await env.studio.projects.create(
    fixtures.workspaceId,
    {
      title: "How a hole becomes a tunnel",
      source: { url: `https://www.instagram.com/reel/DAbcRetry${links}/` },
    },
    actor(),
  );
  if (sourceId === null) throw new Error("no source");
  return env.studio.runs.create(
    { studioProjectId: project.id, tool: "cm.analyze", sourceId },
    actor(),
  );
}

async function runRow(id: string) {
  const [row] = await testDb.db.select().from(studioRuns).where(eq(studioRuns.id, id));
  if (row === undefined) throw new Error("no run");
  return row;
}

async function jobRow(id: string) {
  const [row] = await testDb.db.select().from(jobs).where(eq(jobs.id, id));
  if (row === undefined) throw new Error("no job");
  return row;
}

/** Hands the job to the test device, starts it and fails it with `error`. */
async function failJob(jobId: string, error: JobError) {
  await testDb.db
    .update(jobs)
    .set({ cancelRequestedAt: new Date() })
    .where(and(eq(jobs.status, "queued"), ne(jobs.id, jobId)));
  await testDb.db.update(jobs).set({ notBefore: null }).where(eq(jobs.id, jobId));
  const claimed = await env.dispatcher.claim({
    deviceId: device.deviceId,
    jobTypes: ["tool.run"],
    credits: { producer: 0, render: 0, tool: 1 },
  });
  expect(claimed.map(({ job }) => job.id)).toEqual([jobId]);
  await env.lifecycle.accept(device.deviceId, jobId, BRIDGE_TIMINGS.leaseMs);
  await env.lifecycle.fail(device.deviceId, jobId, error);
}

const rateLimited: JobError = {
  code: "rate_limited",
  message: "Instagram answered 429.",
  retryable: false,
};

describe("automatic retries", () => {
  it("retries a rate limit as the same run, twice, then fails it", async () => {
    const run = await queuedAnalysis();
    await failJob(run.jobId ?? "", rateLimited);
    const second = await vi.waitFor(async () => {
      const row = await runRow(run.id);
      expect(row).toMatchObject({ status: "queued", attempt: 2 });
      return row;
    });
    expect(second.jobId).not.toBe(run.jobId);
    expect(second.error).toMatchObject({ code: "rate_limited" });
    const next = await jobRow(second.jobId ?? "");
    expect(next).toMatchObject({
      status: "queued",
      priority: 5,
      idempotencyKey: runAttemptJobKey(run.id, 2),
      notBefore: new Date(clock.now().getTime() + 5 * MINUTE),
    });
    const detail = await env.studio.runs.get(run.id);
    expect(detail?.run).toMatchObject({
      attempt: 2,
      wait: { reason: "backoff", retryAt: next.notBefore?.toISOString() },
    });

    await failJob(next.id, rateLimited);
    const third = await vi.waitFor(async () => {
      const row = await runRow(run.id);
      expect(row).toMatchObject({ status: "queued", attempt: 3 });
      return row;
    });
    expect((await jobRow(third.jobId ?? "")).notBefore).toEqual(
      new Date(clock.now().getTime() + 20 * MINUTE),
    );

    await failJob(third.jobId ?? "", rateLimited);
    await vi.waitFor(async () => {
      expect(await runRow(run.id)).toMatchObject({
        status: "failed",
        attempt: 3,
        error: { code: "rate_limited" },
      });
    });
  });

  it.each([false, true])(
    "holds exactly one retry for one rate limit (retryable %s)",
    async (retryable) => {
      const run = await queuedAnalysis();
      await failJob(run.jobId ?? "", { ...rateLimited, retryable });
      const second = await vi.waitFor(async () => {
        const row = await runRow(run.id);
        expect(row).toMatchObject({ status: "queued", attempt: 2 });
        return row;
      });
      // Let any other path that could retry it run first.
      await vi.waitFor(async () => {
        expect((await jobRow(run.jobId ?? "")).status).toBe("failed");
      });
      const ofRun = await testDb.db
        .select()
        .from(jobs)
        .where(like(jobs.idempotencyKey, `${runAttemptJobKey(run.id, 1)}%`));
      expect(ofRun.map((job) => job.status).sort()).toEqual(["failed", "queued"]);
      const held = ofRun.find((job) => job.status === "queued");
      expect(held).toMatchObject({
        id: second.jobId,
        priority: 5,
        attempt: 0,
        idempotencyKey: runAttemptJobKey(run.id, 2),
        notBefore: new Date(clock.now().getTime() + 5 * MINUTE),
      });
    },
  );

  it("waits as long as the tool asks", async () => {
    const run = await queuedAnalysis();
    await failJob(run.jobId ?? "", { ...rateLimited, retryAfterS: 90 });
    const row = await vi.waitFor(async () => {
      const found = await runRow(run.id);
      expect(found.attempt).toBe(2);
      return found;
    });
    expect((await jobRow(row.jobId ?? "")).notBefore).toEqual(
      new Date(clock.now().getTime() + 90_000),
    );
  });

  it("retries a network failure once after 30 s", async () => {
    const run = await queuedAnalysis();
    const network: JobError = { code: "network", message: "reset", retryable: false };
    await failJob(run.jobId ?? "", network);
    const second = await vi.waitFor(async () => {
      const row = await runRow(run.id);
      expect(row).toMatchObject({ status: "queued", attempt: 2 });
      return row;
    });
    expect((await jobRow(second.jobId ?? "")).notBefore).toEqual(
      new Date(clock.now().getTime() + 30_000),
    );
    await failJob(second.jobId ?? "", network);
    await vi.waitFor(async () => {
      expect(await runRow(run.id)).toMatchObject({ status: "failed", attempt: 2 });
    });
  });

  it("never retries a login wall", async () => {
    const run = await queuedAnalysis();
    await failJob(run.jobId ?? "", {
      code: "login_required",
      message: "Instagram shows a login wall.",
      retryable: false,
    });
    await vi.waitFor(async () => {
      expect(await runRow(run.id)).toMatchObject({
        status: "failed",
        attempt: 1,
        jobId: run.jobId,
        error: { code: "login_required" },
      });
    });
  });

  it("starts a waiting retry now, and refuses a run that does not wait", async () => {
    const run = await queuedAnalysis();
    await expect(env.studio.runs.retryNow(run.id, actor())).rejects.toMatchObject({
      status: 409,
    });
    await failJob(run.jobId ?? "", rateLimited);
    const second = await vi.waitFor(async () => {
      const row = await runRow(run.id);
      expect(row.attempt).toBe(2);
      return row;
    });
    const enqueued: string[] = [];
    const stop = bus.subscribe("job.enqueued", (event) => {
      enqueued.push(event.payload.jobId);
    });
    const now = await env.studio.runs.retryNow(run.id, actor());
    stop();
    expect(now).toMatchObject({ status: "queued", attempt: 2, wait: { reason: "no_agent" } });
    expect((await jobRow(second.jobId ?? "")).notBefore).toBeNull();
    expect(enqueued).toEqual([second.jobId]);
  });
});
