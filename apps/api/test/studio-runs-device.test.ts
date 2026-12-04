import type { StudioRunWait } from "@loomcast/contracts";
import { jobs, studioRuns } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CapacityReader } from "../src/deps";
import { createEventBus } from "../src/lib/bus";
import { createLogger } from "../src/lib/logger";
import { createCapacityTracker } from "../src/modules/devices/capacity";
import { createStudioService, type RunExecutor } from "../src/modules/studio";
import {
  createPipelineHarness,
  createProject,
  insertDevice,
  insertWorkspace,
  type PipelineHarness,
  studioUser,
} from "./studio-support";

let h: PipelineHarness;
let workspaceId: string;

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h?.close();
});

/** Queues a real job row per run, so the run has a job to wait on. */
const executor: RunExecutor = {
  async enqueue(tx, run) {
    const [job] = await tx
      .insert(jobs)
      .values({ type: "tool.run", workspaceId: run.workspaceId, payload: {}, createdBy: h.userId })
      .returning();
    return { jobId: job?.id ?? null };
  },
  async cancel() {},
};

function studioWith(options: { online?: string[]; wait?: StudioRunWait | null } = {}) {
  const asked: string[] = [];
  const capacity: CapacityReader = {
    snapshot: () => ({ devices: [], queued: { producer: 0, render: 0, tool: 0 } }),
    waitFor(job) {
      asked.push(job.id);
      return options.wait === undefined ? { reason: "no_agent" } : options.wait;
    },
  };
  const online = new Set(options.online ?? []);
  const studio = createStudioService({
    ...h.deps,
    runExecutor: executor,
    presence: { connectedDevices: () => online },
    capacity,
  });
  return { studio, asked };
}

let links = 0;

/** A project with one link source, and that source's id. */
async function projectWithSource() {
  links += 1;
  const project = await createProject(h, workspaceId, {
    source: { url: `https://www.instagram.com/reel/DAbcWait${links}/` },
  });
  const detail = await createStudioService(h.deps).projects.detail(project.id);
  const sourceId = detail?.sources[0]?.id;
  if (sourceId === undefined) throw new Error("the project has no source");
  return { project, sourceId };
}

async function queuedRun(studio: ReturnType<typeof studioWith>["studio"]) {
  const { project, sourceId } = await projectWithSource();
  return studio.runs.create(
    { studioProjectId: project.id, tool: "cm.analyze", sourceId },
    studioUser(h),
  );
}

describe("a run's device", () => {
  it("names the Mac that took it and whether it is online", async () => {
    const mini = await insertDevice(h, "Mac mini");
    const book = await insertDevice(h, "MacBook Pro");
    const { studio } = studioWith({ online: [mini] });
    const { project, sourceId } = await projectWithSource();
    const run = await studio.runs.create(
      { studioProjectId: project.id, tool: "cm.analyze", sourceId },
      studioUser(h),
    );
    expect(run).toMatchObject({ device: null, kind: "tool", attempt: 1, toolLabel: "Analyse" });

    const running = await studio.runs.update(run.id, { status: "running", deviceId: mini });
    expect(running).toMatchObject({
      device: { id: mini, name: "Mac mini", online: true },
      wait: null,
    });
    const moved = await studio.runs.update(run.id, { deviceId: book });
    expect(moved?.device).toEqual({ id: book, name: "MacBook Pro", online: false });
  });
});

describe("why a queued run waits", () => {
  it("waits for an agent when it has no job", async () => {
    const studio = createStudioService(h.deps);
    const run = await queuedRun(studio);
    expect(run).toMatchObject({ status: "queued", jobId: null, wait: { reason: "no_agent" } });
  });

  it.each([
    { reason: "no_agent" },
    { reason: "no_capable_agent" },
    { reason: "busy", ahead: 2 },
    {
      reason: "device_offline",
      deviceId: "6c5b4a39-2817-4f06-a5e4-d3c2b1a09f8e",
      deviceName: "Mac mini",
    },
    { reason: "device_busy", deviceId: "6c5b4a39-2817-4f06-a5e4-d3c2b1a09f8e", ahead: 1 },
  ] as StudioRunWait[])("says $reason as the capacity reader does", async (wait) => {
    const { studio, asked } = studioWith({ wait });
    const run = await queuedRun(studio);
    expect(run.wait).toEqual(wait);
    expect(asked).toContain(run.jobId);
  });

  it("waits out a retry's backoff before asking the capacity reader", async () => {
    const { studio, asked } = studioWith({ wait: { reason: "busy", ahead: 0 } });
    const run = await queuedRun(studio);
    const retryAt = new Date(h.deps.clock.now().getTime() + 10 * 60_000);
    await h.db
      .update(jobs)
      .set({ notBefore: retryAt })
      .where(eq(jobs.id, run.jobId ?? ""));
    asked.length = 0;
    const detail = await studio.runs.get(run.id);
    expect(detail?.run.wait).toEqual({ reason: "backoff", retryAt: retryAt.toISOString() });
    expect(asked).toEqual([]);

    await h.db
      .update(jobs)
      .set({ notBefore: new Date(h.deps.clock.now().getTime() - 1_000) })
      .where(eq(jobs.id, run.jobId ?? ""));
    expect((await studio.runs.get(run.id))?.run.wait).toEqual({ reason: "busy", ahead: 0 });
  });

  it("has no wait once it runs, nor for an outside agent's run", async () => {
    const { studio } = studioWith({ wait: { reason: "busy", ahead: 3 } });
    const run = await queuedRun(studio);
    expect((await studio.runs.update(run.id, { status: "running" }))?.wait).toBeNull();
    const project = await createProject(h, workspaceId);
    const recorded = await studio.runs.record(
      { studioProjectId: project.id, tool: "cm.say", status: "queued" },
      studioUser(h),
    );
    expect(recorded.run.wait).toBeNull();
  });

  it("reads the run's kind, skill, attempt and lineage from its columns", async () => {
    const { studio } = studioWith();
    const run = await queuedRun(studio);
    await h.db
      .update(studioRuns)
      .set({
        kind: "skill",
        tool: "studio.run_skill",
        skill: { name: "build-ladder", version: 7 },
        attempt: 2,
        retryOf: run.id,
      })
      .where(eq(studioRuns.id, run.id));
    expect((await studio.runs.get(run.id))?.run).toMatchObject({
      kind: "skill",
      toolLabel: "build-ladder",
      skill: { name: "build-ladder", version: 7 },
      attempt: 2,
      retryOf: run.id,
      parentRunId: null,
    });
  });
});

describe("the wait reason from the devices module's tracker", () => {
  it("follows the tracker the bridge hub installs into the shared capacity reader", async () => {
    const mini = await insertDevice(h, "Mac mini (tracker)");
    // As in the app: one reader object whose methods the hub replaces in place.
    const capacity: CapacityReader = {
      snapshot: () => ({ devices: [], queued: { producer: 0, render: 0, tool: 0 } }),
      waitFor: () => ({ reason: "no_agent" }),
    };
    const studio = createStudioService({
      ...h.deps,
      runExecutor: executor,
      presence: { connectedDevices: () => new Set([mini]) },
      capacity,
    });
    const run = await queuedRun(studio);
    expect(run.wait).toEqual({ reason: "no_agent" });

    const tracker = createCapacityTracker({
      db: h.db,
      bus: createEventBus(),
      clock: h.deps.clock,
      logger: createLogger({ level: "silent" }),
    });
    const detach = tracker.attach({
      agents: () => [
        {
          deviceId: mini,
          agentVersion: "0.9.0",
          jobTypes: ["tool.run"],
          slots: { producer: 0, render: 0, tool: 1 },
          free: { producer: 0, render: 0, tool: 0 },
          cm: { version: "0.20.0" },
          tools: ["cm.analyze"],
        },
      ],
    });
    capacity.snapshot = () => tracker.snapshot();
    capacity.waitFor = (job) => tracker.waitFor(job);
    await tracker.refresh();
    try {
      // The test executor's job names no tool, so the tracker finds no Mac that lists it.
      expect((await studio.runs.get(run.id))?.run.wait).toEqual({
        reason: "no_capable_agent",
        deviceId: mini,
        deviceName: "Mac mini (tracker)",
      });
      expect(capacity.snapshot().devices.map((device) => device.id)).toContain(mini);
    } finally {
      await detach();
    }
  });
});
