import { randomUUID } from "node:crypto";
import { type Credits, JOB_PRIORITIES, StudioRunWaitSchema } from "@loomcast/contracts";
import { devices, type JobRow, jobs } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createEventBus } from "../src/lib/bus";
import { createLogger } from "../src/lib/logger";
import {
  type AgentLoad,
  type CapacityTracker,
  createCapacityTracker,
} from "../src/modules/devices/capacity";
import { enqueue, type Fixtures, pairDevice, seedWorkspace } from "./bridge-support";
import { createTestClock, type TestClock } from "./support";

let testDb: TestDb;
let fixtures: Fixtures;

beforeAll(async () => {
  testDb = await createTestDb();
  fixtures = await seedWorkspace(testDb.db);
});

afterEach(async () => {
  await testDb.db.delete(jobs);
});

afterAll(async () => {
  await testDb.drop();
});

const slots = (producer: number, tool: number): Credits => ({ producer, render: 0, tool });

function agent(deviceId: string, overrides: Partial<AgentLoad> = {}): AgentLoad {
  return {
    deviceId,
    agentVersion: "0.9.0",
    jobTypes: ["system.ping", "tool.run", "studio.review"],
    slots: slots(1, 1),
    free: slots(0, 0),
    cm: { version: "0.20.0" },
    tools: ["cm.download", "cm.decode", "cm.analyze"],
    ...overrides,
  };
}

const detaches: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(detaches.splice(0).map((detach) => detach()));
});

/** A tracker over `agents` whose cache holds the jobs queued so far. */
async function setup(
  agents: AgentLoad[],
  clock: TestClock = createTestClock(),
): Promise<CapacityTracker> {
  const tracker = createCapacityTracker({
    db: testDb.db,
    bus: createEventBus(),
    clock,
    logger: createLogger({ level: "silent" }),
  });
  detaches.push(tracker.attach({ agents: () => agents }));
  await tracker.refresh();
  return tracker;
}

function analysis(
  extra: { priority?: number; notBefore?: Date | null; deviceAffinity?: string | null } = {},
) {
  return enqueue(testDb.db, createEventBus(), {
    type: "tool.run",
    payload: {
      workspaceId: fixtures.workspaceId,
      studioProjectId: randomUUID(),
      runId: randomUUID(),
      tool: "cm.analyze",
      args: {},
      target: { kind: "url", url: "https://www.instagram.com/reel/DAbc123/" },
    },
    workspaceId: fixtures.workspaceId,
    createdBy: fixtures.userId,
    ...extra,
  });
}

function ping() {
  return enqueue(testDb.db, createEventBus(), {
    workspaceId: fixtures.workspaceId,
    createdBy: fixtures.userId,
  });
}

function wait(tracker: CapacityTracker, job: JobRow) {
  const reason = tracker.waitFor(job);
  if (reason !== null) {
    StudioRunWaitSchema.parse(reason);
  }
  return reason;
}

describe("why a queued job waits", () => {
  it("is no_agent when no studio Mac is connected", async () => {
    expect(wait(await setup([]), await analysis())).toEqual({ reason: "no_agent" });
  });

  it("is no_capable_agent, naming the Mac, when none can run it", async () => {
    const mac = await pairDevice(testDb.db, fixtures.userId, "MacBook Pro");
    const job = await analysis();
    // No tool.run at all (cm missing on that Mac).
    expect(wait(await setup([agent(mac.deviceId, { jobTypes: ["system.ping"] })]), job)).toEqual({
      reason: "no_capable_agent",
      deviceId: mac.deviceId,
      deviceName: "MacBook Pro",
    });
    // The tool is not listed (the breakdown engine is missing).
    expect(wait(await setup([agent(mac.deviceId, { tools: ["cm.download"] })]), job)).toMatchObject(
      { reason: "no_capable_agent", deviceName: "MacBook Pro" },
    );
    // No slot of the class.
    expect(wait(await setup([agent(mac.deviceId, { slots: slots(1, 0) })]), job)).toMatchObject({
      reason: "no_capable_agent",
    });
    // An agent without capabilities may run any tool.
    expect(wait(await setup([agent(mac.deviceId, { tools: null })]), job)).toMatchObject({
      reason: "busy",
    });
  });

  it("is busy with the jobs of its class that come first in claim order", async () => {
    const clock = createTestClock();
    const mac = await pairDevice(testDb.db, fixtures.userId);
    await analysis();
    await analysis();
    await ping(); // another class
    await analysis({ notBefore: new Date(clock.now().getTime() + 60_000) }); // held
    await analysis({ priority: JOB_PRIORITIES.batch }); // older, but batch
    const job = await analysis({ priority: JOB_PRIORITIES.followUp });
    await analysis({ priority: JOB_PRIORITIES.interactive }); // newer, but interactive
    await analysis({ priority: JOB_PRIORITIES.followUp }); // newer, same priority
    const tracker = await setup([agent(mac.deviceId)], clock);
    expect(wait(tracker, job)).toEqual({ reason: "busy", ahead: 3 });
  });

  it("counts a job the cache has not seen yet behind every cached job at its priority", async () => {
    const mac = await pairDevice(testDb.db, fixtures.userId);
    await analysis();
    await analysis({ priority: JOB_PRIORITIES.batch });
    const tracker = await setup([agent(mac.deviceId)]);
    const late = await analysis({ priority: JOB_PRIORITIES.followUp });
    expect(wait(tracker, late)).toEqual({ reason: "busy", ahead: 1 });
    await tracker.refresh();
    expect(wait(tracker, late)).toEqual({ reason: "busy", ahead: 1 });
  });

  it("is backoff with the time of the next attempt", async () => {
    const clock = createTestClock();
    const retryAt = new Date(clock.now().getTime() + 5 * 60_000);
    const job = await analysis({ notBefore: retryAt, priority: JOB_PRIORITIES.followUp });
    const tracker = await setup([], clock);
    expect(wait(tracker, job)).toEqual({
      reason: "backoff",
      retryAt: retryAt.toISOString(),
    });
    clock.advance(5 * 60_000);
    expect(wait(tracker, job)).toEqual({ reason: "no_agent" });
  });

  it("is device_offline when the Mac that holds the analysis is not connected", async () => {
    const mini = await pairDevice(testDb.db, fixtures.userId, "Mac mini");
    const other = await pairDevice(testDb.db, fixtures.userId, "MacBook Pro");
    const job = await analysis({ deviceAffinity: mini.deviceId });
    expect(wait(await setup([agent(other.deviceId)]), job)).toEqual({
      reason: "device_offline",
      deviceId: mini.deviceId,
      deviceName: "Mac mini",
    });
  });

  it("is device_busy with the jobs that Mac may take ahead of it", async () => {
    const mini = await pairDevice(testDb.db, fixtures.userId, "Mac mini");
    const other = await pairDevice(testDb.db, fixtures.userId, "MacBook Pro");
    await analysis(); // any Mac
    await analysis({ deviceAffinity: mini.deviceId });
    await analysis({ deviceAffinity: other.deviceId }); // never goes to the mini
    const job = await analysis({ deviceAffinity: mini.deviceId });
    const tracker = await setup([agent(mini.deviceId), agent(other.deviceId)]);
    expect(wait(tracker, job)).toEqual({
      reason: "device_busy",
      deviceId: mini.deviceId,
      deviceName: "Mac mini",
      ahead: 2,
    });
    // Online but unable: the affinity Mac is named.
    const unable = await setup([agent(mini.deviceId, { tools: [] })]);
    expect(wait(unable, job)).toEqual({
      reason: "no_capable_agent",
      deviceId: mini.deviceId,
      deviceName: "Mac mini",
    });
  });

  it("ignores affinity to a revoked Mac, as the dispatcher does", async () => {
    const gone = await pairDevice(testDb.db, fixtures.userId, "Old Mac");
    const job = await analysis({ deviceAffinity: gone.deviceId });
    await testDb.db
      .update(devices)
      .set({ revokedAt: new Date() })
      .where(eq(devices.id, gone.deviceId));
    expect(wait(await setup([]), job)).toEqual({ reason: "no_agent" });
  });

  it("is null for a job that is not waiting", async () => {
    const job = await analysis();
    const tracker = await setup([]);
    expect(wait(tracker, { ...job, status: "running" })).toBeNull();
    expect(wait(tracker, { ...job, cancelRequestedAt: new Date() })).toBeNull();
  });
});
