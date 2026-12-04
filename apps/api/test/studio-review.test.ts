import { BRIDGE_TIMINGS, type JobType } from "@loomcast/contracts";
import { jobs, studioRuns, studioSources } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq, ne } from "drizzle-orm";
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
import { createStudioService } from "../src/modules/studio/service";
import { type Fixtures, pairDevice, seedWorkspace, type TestDevice } from "./bridge-support";
import { createTestClock } from "./support";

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
  const jobsService = createJobsService({ db, bus });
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

async function queuedAnalysis(
  extra: { followUps?: ["review"]; conversationId?: string; requestedVia?: "chat" } = {},
) {
  links += 1;
  const { project, sourceId } = await env.studio.projects.create(
    fixtures.workspaceId,
    {
      title: "How a hole becomes a tunnel",
      source: { url: `https://www.instagram.com/reel/DAbcReview${links}/` },
    },
    actor(),
  );
  if (sourceId === null) throw new Error("no source");
  return env.studio.runs.start(
    { studioProjectId: project.id, tool: "cm.analyze", sourceId, ...extra },
    actor(),
  );
}

/** Hands the job to the test device and starts it. */
async function startJob(jobId: string, type: JobType = "tool.run") {
  await testDb.db
    .update(jobs)
    .set({ cancelRequestedAt: new Date() })
    .where(and(eq(jobs.status, "queued"), ne(jobs.id, jobId)));
  const claimed = await env.dispatcher.claim({
    deviceId: device.deviceId,
    jobTypes: [type],
    credits: { producer: 1, render: 0, tool: 1 },
  });
  expect(claimed.map(({ job }) => job.id)).toEqual([jobId]);
  await env.lifecycle.accept(device.deviceId, jobId, BRIDGE_TIMINGS.leaseMs);
}

const CM_ITEM = "library/instagram/mildly.elsewhere/DAbcReview";

/** An analysis that succeeded on the test device, optionally asking for the review. */
async function analysed(followUps?: ["review"]) {
  const { run } = await queuedAnalysis(followUps === undefined ? {} : { followUps });
  await startJob(run.jobId ?? "");
  await env.lifecycle.complete(device.deviceId, run.jobId ?? "", {
    summary: "cm analyze finished: 14 shots.",
    data: { shots: 14, reviewed: false, cmItem: CM_ITEM },
    artifactIds: [],
    cmVersion: "0.20.0",
  });
  await vi.waitFor(async () => {
    expect((await env.studio.runs.get(run.id))?.run.status).toBe("succeeded");
  });
  return run;
}

async function reviewsOf(analysisId: string) {
  return testDb.db.select().from(studioRuns).where(eq(studioRuns.parentRunId, analysisId));
}

describe("the eye review", () => {
  it("checks only a succeeded analysis that says where cm keeps it", async () => {
    const { run: queued } = await queuedAnalysis();
    await expect(env.studio.runs.review(queued.id, actor())).rejects.toMatchObject({
      status: 400,
    });
    const run = await analysed();
    await testDb.db
      .update(studioRuns)
      .set({ data: { cmItem: "library/../../etc" } })
      .where(eq(studioRuns.id, run.id));
    await expect(env.studio.runs.review(run.id, actor())).rejects.toMatchObject({ status: 400 });
  });

  it("runs on the Mac that holds the analysis, once while active", async () => {
    const run = await analysed();
    const { run: review, reused } = await env.studio.runs.review(run.id, actor());
    expect(reused).toBe(false);
    expect(review).toMatchObject({
      kind: "review",
      tool: "studio.review",
      toolLabel: "Eye review",
      status: "queued",
      parentRunId: run.id,
      sourceId: run.sourceId,
    });
    const [job] = await testDb.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, review.jobId ?? ""));
    expect(job).toMatchObject({
      type: "studio.review",
      deviceAffinity: device.deviceId,
      priority: 0,
      payload: {
        runId: review.id,
        analysisRunId: run.id,
        cmItem: CM_ITEM,
        studioProjectId: run.studioProjectId,
      },
    });
    const again = await env.studio.runs.review(run.id, actor());
    expect(again).toMatchObject({ run: { id: review.id }, reused: true });
    await env.studio.runs.cancel(review.id, actor());
  });

  it("follows an analysis that asked for it, once, as a follow-up", async () => {
    const run = await analysed(["review"]);
    const [review] = await vi.waitFor(async () => {
      const rows = await reviewsOf(run.id);
      expect(rows).toHaveLength(1);
      return rows;
    });
    expect(review).toMatchObject({
      kind: "review",
      status: "queued",
      requestedByUser: fixtures.userId,
    });
    const [job] = await testDb.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, review?.jobId ?? ""));
    expect(job).toMatchObject({ priority: 5, deviceAffinity: device.deviceId });
    const again = await env.studio.runs.review(run.id, { kind: "system" }, { followUp: true });
    expect(again.reused).toBe(true);
    expect(await reviewsOf(run.id)).toHaveLength(1);

    // Cancelling the analysis cancels the review queued after it.
    await env.studio.runs.cancel(run.id, actor());
    await vi.waitFor(async () => {
      expect((await reviewsOf(run.id))[0]?.status).toBe("cancelled");
    });
  });

  it("marks the source as checked by eye when the review succeeds", async () => {
    const run = await analysed();
    const { run: review } = await env.studio.runs.review(run.id, actor());
    await startJob(review.jobId ?? "", "studio.review");
    await env.lifecycle.complete(device.deviceId, review.jobId ?? "", {
      summary: "Checked by eye: 3 of 14 shots changed.",
      data: {
        reviewed: true,
        shots: 14,
        changedShots: 3,
        madeWith: { "3d_render": 9, filmed: 5 },
        reviewOf: run.id,
      },
      artifactIds: [],
      cmVersion: "0.20.0",
    });
    await vi.waitFor(async () => {
      expect((await env.studio.runs.get(review.id))?.run).toMatchObject({
        status: "succeeded",
        device: { id: device.deviceId },
        data: { reviewed: true, changedShots: 3 },
      });
    });
    const [source] = await testDb.db
      .select()
      .from(studioSources)
      .where(eq(studioSources.id, run.sourceId ?? ""));
    expect(source?.facts).toMatchObject({ reviewed: true, shots: 14, cmItem: CM_ITEM });
  });
});
