import { randomUUID } from "node:crypto";
import { JOB_PRIORITIES, type JobError } from "@loomcast/contracts";
import { type JobRow, jobs } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createEventBus } from "../src/lib/bus";
import { createJobLifecycle } from "../src/modules/jobs/lifecycle";
import { createJobsService } from "../src/modules/jobs/service";
import { enqueue, type Fixtures, pairDevice, seedWorkspace } from "./bridge-support";
import { createTestClock } from "./support";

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

const MINUTE = 60_000;

async function failedRun(error: JobError, deviceAffinity: string | null = null): Promise<JobRow> {
  const job = await enqueue(testDb.db, createEventBus(), {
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
    deviceAffinity,
  });
  const [row] = await testDb.db
    .update(jobs)
    .set({ status: "failed", error, finishedAt: new Date() })
    .where(eq(jobs.id, job.id))
    .returning();
  if (row === undefined) {
    throw new Error("job was not updated");
  }
  return row;
}

const error = (code: string, retryAfterS?: number): JobError => ({
  code,
  message: code,
  retryable: true,
  ...(retryAfterS === undefined ? {} : { retryAfterS }),
});

describe("scheduleRetry", () => {
  const clock = createTestClock();
  const service = () => createJobsService({ db: testDb.db, bus: createEventBus(), clock });

  it("queues a rate-limited run again at priority 5 after 5, then 20 minutes, three tries in all", async () => {
    const mac = await pairDevice(testDb.db, fixtures.userId);
    const failed = await failedRun(error("rate_limited"), mac.deviceId);
    const first = await service().scheduleRetry(testDb.db, failed, {
      attempt: 1,
      idempotencyKey: "studio.run:r1:2",
    });
    expect(first?.created).toBe(true);
    expect(first?.job).toMatchObject({
      type: "tool.run",
      status: "queued",
      payload: failed.payload,
      workspaceId: failed.workspaceId,
      deviceAffinity: mac.deviceId,
      priority: JOB_PRIORITIES.followUp,
      notBefore: new Date(clock.now().getTime() + 5 * MINUTE),
      idempotencyKey: "studio.run:r1:2",
    });
    const second = await service().scheduleRetry(testDb.db, failed, {
      attempt: 2,
      idempotencyKey: "studio.run:r1:3",
    });
    expect(second?.job.notBefore).toEqual(new Date(clock.now().getTime() + 20 * MINUTE));
    expect(
      await service().scheduleRetry(testDb.db, failed, {
        attempt: 3,
        idempotencyKey: "studio.run:r1:4",
      }),
    ).toBeNull();
  });

  it("waits for cm's retry hint when it gives one", async () => {
    const failed = await failedRun(error("rate_limited", 90));
    const retry = await service().scheduleRetry(testDb.db, failed, {
      attempt: 1,
      idempotencyKey: "studio.run:r2:2",
    });
    expect(retry?.job.notBefore).toEqual(new Date(clock.now().getTime() + 90_000));
  });

  it("retries network and item_busy once, and never a kind that cannot succeed", async () => {
    const network = await failedRun(error("network"));
    const once = await service().scheduleRetry(testDb.db, network, {
      attempt: 1,
      idempotencyKey: "studio.run:r3:2",
    });
    expect(once?.job.notBefore).toEqual(new Date(clock.now().getTime() + 30_000));
    expect(
      await service().scheduleRetry(testDb.db, network, { attempt: 2, idempotencyKey: "k3" }),
    ).toBeNull();

    const busy = await failedRun(error("item_busy"));
    const later = await service().scheduleRetry(testDb.db, busy, {
      attempt: 1,
      idempotencyKey: "studio.run:r4:2",
    });
    expect(later?.job.notBefore).toEqual(new Date(clock.now().getTime() + 2 * MINUTE));

    for (const code of ["login_required", "private_or_removed", "cm_failed", "agent_lost"]) {
      const failed = await failedRun(error(code));
      expect(
        await service().scheduleRetry(testDb.db, failed, { attempt: 1, idempotencyKey: code }),
      ).toBeNull();
    }
  });

  it("answers the first retry for a repeated key and takes a new payload", async () => {
    const failed = await failedRun(error("network"));
    const payload = { ...failed.payload, args: { force: true } };
    const first = await service().scheduleRetry(testDb.db, failed, {
      attempt: 1,
      idempotencyKey: "studio.run:r5:2",
      payload,
    });
    const again = await service().scheduleRetry(testDb.db, failed, {
      attempt: 1,
      idempotencyKey: "studio.run:r5:2",
      payload,
    });
    expect(again).toMatchObject({ created: false, job: { id: first?.job.id } });
    expect(first?.job.payload).toMatchObject({ args: { force: true } });
  });
});

describe("a failed attempt with a studio error kind", () => {
  async function dispatched() {
    const mac = await pairDevice(testDb.db, fixtures.userId);
    const failed = await failedRun(error("network"));
    const [row] = await testDb.db
      .update(jobs)
      .set({
        status: "running",
        error: null,
        finishedAt: null,
        claimedByDevice: mac.deviceId,
        attempt: 1,
      })
      .where(eq(jobs.id, failed.id))
      .returning();
    if (row === undefined) {
      throw new Error("job was not updated");
    }
    return { job: row, deviceId: mac.deviceId };
  }

  const lifecycle = () =>
    createJobLifecycle({ db: testDb.db, bus: createEventBus(), clock: createTestClock() });

  it("fails the job, leaving the delayed retry to the run", async () => {
    for (const code of ["rate_limited", "network", "item_busy"]) {
      const { job, deviceId } = await dispatched();
      const outcome = await lifecycle().fail(deviceId, job.id, error(code));
      expect(outcome.job).toMatchObject({ status: "failed", error: { code } });
    }
  });

  it("still goes straight back to the queue for a lost agent, a failed upload or another retryable code", async () => {
    // A failed upload's next attempt skips cm's work (spec 4c: retried as before).
    for (const code of ["agent_lost", "upload_failed", "interrupted"]) {
      const { job, deviceId } = await dispatched();
      const outcome = await lifecycle().fail(deviceId, job.id, error(code));
      expect(outcome.job).toMatchObject({ status: "queued", claimedByDevice: null });
    }
  });
});
