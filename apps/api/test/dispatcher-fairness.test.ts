import type { Credits, JobCredentials, JobType } from "@loomcast/contracts";
import { createDb, type DbHandle, devices, type JobRow, jobs } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createEventBus } from "../src/lib/bus";
import { systemClock } from "../src/lib/clock";
import { createLogger } from "../src/lib/logger";
import {
  createDispatcher,
  type Dispatcher,
  type DispatchSession,
  type DispatchTarget,
  loadOf,
} from "../src/modules/jobs/dispatcher";
import { createJobLifecycle } from "../src/modules/jobs/lifecycle";
import { enqueue, type Fixtures, pairDevice, seedWorkspace } from "./bridge-support";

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

/**
 * A connected agent as the dispatcher sees it: each assignment takes one free credit, as the
 * bridge session's pending count does.
 */
class FakeSession implements DispatchSession {
  readonly assigned: JobRow[] = [];
  constructor(
    readonly deviceId: string,
    readonly free: Credits,
    readonly slots: Credits = { ...free },
    readonly jobTypes: readonly JobType[] = ["system.ping"],
  ) {}

  target(): DispatchTarget {
    return {
      deviceId: this.deviceId,
      jobTypes: this.jobTypes,
      credits: { ...this.free },
      slots: { ...this.slots },
    };
  }

  assign(job: JobRow, _credentials: JobCredentials | null): boolean {
    this.free.producer -= 1;
    this.assigned.push(job);
    return true;
  }
}

function dispatcherFor(sessions: () => DispatchSession[]): Dispatcher {
  const handle = createDb(testDb.url, { max: 4 });
  handles.push(handle);
  const bus = createEventBus();
  const logger = createLogger({ level: "silent" });
  const lifecycle = createJobLifecycle({ db: handle.db, bus, clock: systemClock });
  return createDispatcher({ db: handle.db, bus, clock: systemClock, logger, lifecycle, sessions });
}

async function queuePings(count: number): Promise<JobRow[]> {
  const bus = createEventBus();
  const rows: JobRow[] = [];
  for (let index = 0; index < count; index += 1) {
    rows.push(
      await enqueue(testDb.db, bus, {
        workspaceId: fixtures.workspaceId,
        createdBy: fixtures.userId,
      }),
    );
  }
  return rows;
}

const credits = (producer: number): Credits => ({ producer, render: 0, tool: 0 });

describe("fair dispatch", () => {
  it("gives two agents with two free slots one job each for two jobs", async () => {
    for (let round = 0; round < 4; round += 1) {
      const a = new FakeSession(
        (await pairDevice(testDb.db, fixtures.userId)).deviceId,
        credits(2),
      );
      const b = new FakeSession(
        (await pairDevice(testDb.db, fixtures.userId)).deviceId,
        credits(2),
      );
      await queuePings(2);
      await dispatcherFor(() => [a, b]).run();
      expect([a.assigned.length, b.assigned.length]).toEqual([1, 1]);
      await testDb.db.delete(jobs);
    }
  });

  it("serves the least loaded agent first", async () => {
    // A runs one job of two slots; B is idle. B gets the one queued job, whatever the rotation
    // (which alternates between rounds of one dispatcher).
    let sessions: DispatchSession[] = [];
    const dispatcher = dispatcherFor(() => sessions);
    for (let round = 0; round < 4; round += 1) {
      const a = new FakeSession(
        (await pairDevice(testDb.db, fixtures.userId)).deviceId,
        credits(1),
        credits(2),
      );
      const b = new FakeSession(
        (await pairDevice(testDb.db, fixtures.userId)).deviceId,
        credits(2),
      );
      sessions = [a, b];
      const [job] = await queuePings(1);
      await dispatcher.run();
      expect(a.assigned).toEqual([]);
      expect(b.assigned.map((row) => row.id)).toEqual([job?.id]);
      await testDb.db.delete(jobs);
    }
  });

  it("keeps passing until every free slot is used or the queue is empty", async () => {
    const a = new FakeSession((await pairDevice(testDb.db, fixtures.userId)).deviceId, credits(2));
    const b = new FakeSession((await pairDevice(testDb.db, fixtures.userId)).deviceId, credits(1));
    const queued = await queuePings(5);
    await dispatcherFor(() => [a, b]).run();
    expect(a.assigned).toHaveLength(2);
    expect(b.assigned).toHaveLength(1);
    // The oldest jobs went first.
    const sent = [...a.assigned, ...b.assigned].map((row) => row.id).sort();
    expect(sent).toEqual(
      queued
        .slice(0, 3)
        .map((row) => row.id)
        .sort(),
    );
  });

  it("keeps a job for its offline affinity Mac, and releases it once that Mac is revoked", async () => {
    const holder = await pairDevice(testDb.db, fixtures.userId, "Mac mini");
    const other = new FakeSession(
      (await pairDevice(testDb.db, fixtures.userId)).deviceId,
      credits(2),
    );
    const job = await enqueue(testDb.db, createEventBus(), {
      workspaceId: fixtures.workspaceId,
      createdBy: fixtures.userId,
      deviceAffinity: holder.deviceId,
    });
    const dispatcher = dispatcherFor(() => [other]);
    await dispatcher.run();
    expect(other.assigned).toEqual([]);

    await testDb.db
      .update(devices)
      .set({ revokedAt: new Date() })
      .where(eq(devices.id, holder.deviceId));
    await dispatcher.run();
    expect(other.assigned.map((row) => row.id)).toEqual([job.id]);
  });

  it("measures load as busy over slots and treats unknown slots as the free credits", () => {
    const target = (free: number, slots?: number): DispatchTarget => ({
      deviceId: "d",
      jobTypes: ["system.ping"],
      credits: credits(free),
      ...(slots === undefined ? {} : { slots: credits(slots) }),
    });
    expect(loadOf(target(1, 2), "producer")).toBe(0.5);
    expect(loadOf(target(2), "producer")).toBe(0);
    expect(loadOf(target(0, 0), "producer")).toBe(1);
    expect(loadOf(target(3, 2), "producer")).toBe(0);
  });
});
