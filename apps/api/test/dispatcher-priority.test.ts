import { randomUUID } from "node:crypto";
import {
  type Credits,
  getJobDefinition,
  JOB_PRIORITIES,
  type JobCredentials,
  type JobType,
} from "@loomcast/contracts";
import { createDb, type DbHandle, type JobRow, jobs } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createEventBus } from "../src/lib/bus";
import type { Clock } from "../src/lib/clock";
import { createLogger } from "../src/lib/logger";
import {
  createDispatcher,
  type Dispatcher,
  type DispatchSession,
  type DispatchTarget,
} from "../src/modules/jobs/dispatcher";
import { createJobLifecycle } from "../src/modules/jobs/lifecycle";
import { createReaper, type ReaperTimers } from "../src/modules/jobs/reaper";
import { createJobsService } from "../src/modules/jobs/service";
import { enqueue, type Fixtures, pairDevice, seedWorkspace } from "./bridge-support";
import { createTestClock, type TestClock } from "./support";

let testDb: TestDb;
let fixtures: Fixtures;
const handles: DbHandle[] = [];

beforeAll(async () => {
  testDb = await createTestDb();
  fixtures = await seedWorkspace(testDb.db);
});

afterEach(async () => {
  await testDb.db.delete(jobs);
});

afterAll(async () => {
  await Promise.all(handles.map((handle) => handle.close()));
  await testDb.drop();
});

class FakeSession implements DispatchSession {
  readonly assigned: JobRow[] = [];
  constructor(
    readonly deviceId: string,
    readonly free: Credits,
    readonly jobTypes: readonly JobType[] = ["system.ping"],
  ) {}

  target(): DispatchTarget {
    return { deviceId: this.deviceId, jobTypes: this.jobTypes, credits: { ...this.free } };
  }

  assign(job: JobRow, _credentials: JobCredentials | null): boolean {
    this.free[getJobDefinition(job.type).concurrencyClass] -= 1;
    this.assigned.push(job);
    return true;
  }
}

function dispatcherFor(sessions: () => DispatchSession[], clock: Clock): Dispatcher {
  const handle = createDb(testDb.url, { max: 4 });
  handles.push(handle);
  const bus = createEventBus();
  const logger = createLogger({ level: "silent" });
  const lifecycle = createJobLifecycle({ db: handle.db, bus, clock });
  return createDispatcher({ db: handle.db, bus, clock, logger, lifecycle, sessions });
}

function ping(extra: { priority?: number; notBefore?: Date | null } = {}) {
  return enqueue(testDb.db, createEventBus(), {
    workspaceId: fixtures.workspaceId,
    createdBy: fixtures.userId,
    ...extra,
  });
}

function toolRun(priority: number) {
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
    priority,
  });
}

const producer = (count: number): Credits => ({ producer: count, render: 0, tool: 0 });
const tool = (count: number): Credits => ({ producer: 0, render: 0, tool: count });

describe("claim order", () => {
  it("claims priority 0 before 10 whatever the age, then by age", async () => {
    const clock = createTestClock();
    const device = await pairDevice(testDb.db, fixtures.userId);
    const batch = await ping({ priority: JOB_PRIORITIES.batch });
    const followUp = await ping({ priority: JOB_PRIORITIES.followUp });
    const first = await ping();
    const second = await ping();
    const dispatcher = dispatcherFor(() => [], clock);
    const claimed = await dispatcher.claim({
      deviceId: device.deviceId,
      jobTypes: ["system.ping"],
      credits: producer(4),
    });
    expect(claimed.map(({ job }) => job.id)).toEqual([first.id, second.id, followUp.id, batch.id]);
  });

  it("skips a job held by not_before and claims it once due", async () => {
    const clock: TestClock = createTestClock();
    const device = await pairDevice(testDb.db, fixtures.userId);
    const held = await ping({ notBefore: new Date(clock.now().getTime() + 60_000) });
    const target = { deviceId: device.deviceId, jobTypes: ["system.ping" as const] };
    const dispatcher = dispatcherFor(() => [], clock);
    expect(await dispatcher.claim({ ...target, credits: producer(1) })).toEqual([]);
    clock.advance(59_999);
    expect(await dispatcher.claim({ ...target, credits: producer(1) })).toEqual([]);
    clock.advance(1);
    const claimed = await dispatcher.claim({ ...target, credits: producer(1) });
    expect(claimed.map(({ job }) => job.id)).toEqual([held.id]);
  });

  it("stores the priority and not_before given to enqueue and refuses a priority out of range", async () => {
    const notBefore = new Date(Date.now() + 5 * 60_000);
    const job = await ping({ priority: JOB_PRIORITIES.followUp, notBefore });
    expect(job).toMatchObject({ priority: 5, notBefore });
    expect((await ping()).priority).toBe(JOB_PRIORITIES.interactive);
    await expect(ping({ priority: 101 })).rejects.toMatchObject({ status: 400 });
  });

  it("releases a held job early and wakes the dispatcher", async () => {
    const bus = createEventBus();
    const woken: string[] = [];
    bus.subscribe("job.enqueued", (event) => {
      woken.push(event.payload.jobId);
    });
    const service = createJobsService({ db: testDb.db, bus });
    const held = await ping({ notBefore: new Date(Date.now() + 60_000) });
    const released = await service.releaseNow(testDb.db, held.id);
    expect(released).toMatchObject({ id: held.id, notBefore: null, status: "queued" });
    expect(woken).toEqual([held.id]);
    // Nothing to release a second time, and a job that is not held is left alone.
    expect(await service.releaseNow(testDb.db, held.id)).toBeNull();
    expect(await service.releaseNow(testDb.db, "not-an-id")).toBeNull();
  });
});

describe("batch reserve", () => {
  it("with two Macs, batch jobs leave the last free tool slot alone", async () => {
    const clock = createTestClock();
    const a = new FakeSession((await pairDevice(testDb.db, fixtures.userId)).deviceId, tool(1), [
      "tool.run",
    ]);
    const b = new FakeSession((await pairDevice(testDb.db, fixtures.userId)).deviceId, tool(1), [
      "tool.run",
    ]);
    await toolRun(JOB_PRIORITIES.batch);
    await toolRun(JOB_PRIORITIES.batch);
    const dispatcher = dispatcherFor(() => [a, b], clock);
    await dispatcher.run();
    expect(a.assigned.length + b.assigned.length).toBe(1);

    // An interactive run may take the reserved slot.
    const interactive = await toolRun(JOB_PRIORITIES.interactive);
    await dispatcher.run();
    const sent = [...a.assigned, ...b.assigned].map((job) => job.id);
    expect(sent).toHaveLength(2);
    expect(sent).toContain(interactive.id);
  });

  it("with a single Mac, batch work runs once nothing interactive waits", async () => {
    const clock = createTestClock();
    const only = new FakeSession((await pairDevice(testDb.db, fixtures.userId)).deviceId, tool(1), [
      "tool.run",
    ]);
    const batch = await toolRun(JOB_PRIORITIES.batch);
    await dispatcherFor(() => [only], clock).run();
    expect(only.assigned.map((job) => job.id)).toEqual([batch.id]);
  });

  it("never holds back other classes", async () => {
    const clock = createTestClock();
    const a = new FakeSession((await pairDevice(testDb.db, fixtures.userId)).deviceId, producer(1));
    const b = new FakeSession((await pairDevice(testDb.db, fixtures.userId)).deviceId, producer(1));
    await ping({ priority: JOB_PRIORITIES.batch });
    await ping({ priority: JOB_PRIORITIES.batch });
    await dispatcherFor(() => [a, b], clock).run();
    expect(a.assigned.length + b.assigned.length).toBe(2);
  });
});

describe("due timer", () => {
  /** Timers that only fire when the test says so. */
  function manualTimers() {
    const armed = new Map<number, { callback: () => void; ms: number }>();
    let next = 0;
    const timers: ReaperTimers = {
      set(callback, ms) {
        next += 1;
        armed.set(next, { callback, ms });
        return next;
      },
      clear(handle) {
        armed.delete(handle as number);
      },
    };
    return {
      timers,
      armed,
      fire() {
        const entries = [...armed.entries()];
        armed.clear();
        for (const [, entry] of entries) {
          entry.callback();
        }
      },
    };
  }

  it("wakes a dispatch round when the earliest not_before comes due", async () => {
    const clock = createTestClock();
    const handle = createDb(testDb.url, { max: 2 });
    handles.push(handle);
    const lifecycle = createJobLifecycle({ db: handle.db, bus: createEventBus(), clock });
    const manual = manualTimers();
    let rounds = 0;
    const reaper = createReaper({
      lifecycle,
      logger: createLogger({ level: "silent" }),
      clock,
      intervalMs: 60 * 60_000,
      timers: manual.timers,
      onDue: () => {
        rounds += 1;
      },
    });
    // Not started: nothing is armed.
    expect(await reaper.wake()).toBeNull();
    reaper.start();
    try {
      const start = clock.now().getTime();
      await ping({ notBefore: new Date(start + 120_000) });
      const sooner = await ping({ notBefore: new Date(start + 60_000) });
      // A cancelled job never wakes anything.
      const cancelled = await ping({ notBefore: new Date(start + 1_000) });
      await testDb.db
        .update(jobs)
        .set({ cancelRequestedAt: new Date() })
        .where(eq(jobs.id, cancelled.id));

      expect(await reaper.wake()).toEqual(sooner.notBefore);
      expect([...manual.armed.values()].map((entry) => entry.ms)).toEqual([60_000]);

      // Waking again for the same time keeps the one timer.
      await reaper.wake();
      expect(manual.armed.size).toBe(1);

      clock.advance(60_000);
      manual.fire();
      expect(rounds).toBe(1);
      // It looks again and waits for the next held job.
      await expect
        .poll(() => [...manual.armed.values()].map((entry) => entry.ms))
        .toEqual([60_000]);
    } finally {
      reaper.stop();
    }
    expect(manual.armed.size).toBe(0);
  });
});
