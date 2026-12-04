import { BRIDGE_TIMINGS, type JobError } from "@loomcast/contracts";
import { jobs, messages, studioArtifacts } from "@loomcast/db";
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
import { runResultData } from "../src/modules/studio/runs";
import { createStudioService } from "../src/modules/studio/service";
import {
  createConversation,
  type Fixtures,
  pairDevice,
  seedWorkspace,
  type TestDevice,
} from "./bridge-support";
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
  const studio = createStudioService({ db, bus, clock, logger, assets, runExecutor });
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
      source: { url: `https://www.instagram.com/reel/DAbcWarn${links}/` },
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
async function startJob(jobId: string) {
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

async function addOutput(runId: string, studioProjectId: string, role: string) {
  await testDb.db.insert(studioArtifacts).values({
    studioProjectId,
    workspaceId: fixtures.workspaceId,
    runId,
    kind: "document",
    role,
    title: role,
    text: "# Output",
    origin: "run",
  });
}

describe("warnings and partial outputs", () => {
  it("keeps a tool's warnings and the run's follow-ups when it succeeds", async () => {
    const conversationId = await createConversation(testDb.db, fixtures);
    const { run } = await queuedAnalysis({
      followUps: ["review"],
      conversationId,
      requestedVia: "chat",
    });
    await startJob(run.jobId ?? "");
    await env.lifecycle.complete(device.deviceId, run.jobId ?? "", {
      summary: "cm analyze finished: 14 shots.",
      data: {
        shots: 14,
        followUps: [],
        warnings: [
          { code: "stems_failed", message: "Splitting voice and music failed." },
          { code: "", message: "no code" },
          "not a warning",
        ],
      },
      artifactIds: [],
      cmVersion: "0.20.0",
    });
    const detail = await vi.waitFor(async () => {
      const found = await env.studio.runs.get(run.id);
      expect(found?.run.status).toBe("succeeded");
      return found;
    });
    expect(detail?.run.warnings).toEqual([
      { code: "stems_failed", message: "Splitting voice and music failed." },
    ]);
    expect(detail?.run.data).toMatchObject({ shots: 14, followUps: ["review"] });
    const [message] = await testDb.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId));
    expect(message?.content.text).toContain("It finished with 1 warning.");
  });

  it("keeps the outputs saved before a run failed", async () => {
    const { run } = await queuedAnalysis();
    await startJob(run.jobId ?? "");
    for (const role of ["decode.transcript", "decode.timeline", "analysis.video"]) {
      await addOutput(run.id, run.studioProjectId, role);
    }
    const error: JobError = {
      code: "output_missing",
      message: "breakdown.json was not written.",
      retryable: false,
    };
    await env.lifecycle.fail(device.deviceId, run.jobId ?? "", error);
    const failed = await vi.waitFor(async () => {
      const found = await env.studio.runs.get(run.id);
      expect(found?.run.status).toBe("failed");
      return found;
    });
    expect(failed?.run).toMatchObject({ artifactCount: 3, error: { code: "output_missing" } });
    expect(failed?.artifacts).toHaveLength(3);
  });

  it("drops malformed warnings and caps them", () => {
    const many = Array.from({ length: 60 }, (_, index) => ({ code: `w${index}`, message: "x" }));
    expect(runResultData({}, { warnings: many }).warnings).toHaveLength(50);
    expect(runResultData({}, { warnings: "stems" })).toEqual({});
    expect(runResultData({ followUps: ["review"], shots: 3 }, { shots: 4 })).toEqual({
      shots: 4,
      followUps: ["review"],
    });
  });
});
