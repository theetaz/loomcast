import { randomUUID } from "node:crypto";
import {
  type Credits,
  type DeviceCapacity,
  DevicesCapacitySchema,
  STUDIO_REVIEW_LABEL,
} from "@loomcast/contracts";
import { devices, jobs } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { RegisterModule } from "../src/deps";
import { type BusEventOf, createEventBus } from "../src/lib/bus";
import { systemClock } from "../src/lib/clock";
import { createLogger } from "../src/lib/logger";
import {
  type AgentLoad,
  canRun,
  createCapacityTracker,
  jobLabel,
} from "../src/modules/devices/capacity";
import {
  type BridgeServer,
  enqueue,
  FakeAgent,
  type Fixtures,
  pairDevice,
  seedWorkspace,
  startBridgeServer,
  trackUnhandledRejections,
} from "./bridge-support";
import { createTestApp, insertUser, login, send } from "./support";

let testDb: TestDb;
let fixtures: Fixtures;
const rejections = trackUnhandledRejections();
const servers: BridgeServer[] = [];
const agents: FakeAgent[] = [];

beforeAll(async () => {
  testDb = await createTestDb({ max: 10 });
  fixtures = await seedWorkspace(testDb.db);
});

afterEach(async () => {
  for (const agent of agents.splice(0)) {
    if (agent.ws.readyState === agent.ws.OPEN) {
      await agent.close();
    }
  }
  for (const server of servers.splice(0)) {
    await server.close();
  }
  await testDb.db.delete(jobs);
});

afterAll(async () => {
  rejections.stop();
  expect(rejections.reasons).toEqual([]);
  await testDb.drop();
});

const credits = (producer: number, tool = 0): Credits => ({ producer, render: 0, tool });

function load(deviceId: string, overrides: Partial<AgentLoad> = {}): AgentLoad {
  return {
    deviceId,
    agentVersion: "0.9.0",
    jobTypes: ["system.ping", "tool.run"],
    slots: credits(1, 2),
    free: credits(1, 1),
    cm: { version: "0.20.0" },
    tools: ["cm.analyze"],
    ...overrides,
  };
}

function toolRunPayload(runId = randomUUID()) {
  return {
    workspaceId: fixtures.workspaceId,
    studioProjectId: randomUUID(),
    runId,
    tool: "cm.analyze",
    args: {},
    target: { kind: "url", url: "https://www.instagram.com/reel/DAbc123/" },
  };
}

function byId(capacity: { devices: DeviceCapacity[] }, id: string): DeviceCapacity | undefined {
  return capacity.devices.find((device) => device.id === id);
}

describe("capacity snapshot", () => {
  it("reports slots, load and running jobs of online devices, and the queue per class", async () => {
    const online = await pairDevice(testDb.db, fixtures.userId, "Mac mini");
    const offline = await pairDevice(testDb.db, fixtures.userId, "MacBook Pro");
    const revoked = await pairDevice(testDb.db, fixtures.userId, "Old Mac");
    await testDb.db
      .update(devices)
      .set({ revokedAt: new Date(), agentVersion: "0.1.0" })
      .where(eq(devices.id, revoked.deviceId));
    await testDb.db
      .update(devices)
      .set({ agentVersion: "0.8.0" })
      .where(eq(devices.id, offline.deviceId));

    const bus = createEventBus();
    const runId = randomUUID();
    const running = await enqueue(testDb.db, bus, {
      type: "tool.run",
      payload: toolRunPayload(runId),
      workspaceId: fixtures.workspaceId,
      createdBy: fixtures.userId,
    });
    const startedAt = new Date("2026-12-04T10:00:00.000Z");
    await testDb.db
      .update(jobs)
      .set({ status: "running", claimedByDevice: online.deviceId, startedAt })
      .where(eq(jobs.id, running.id));
    await enqueue(testDb.db, bus, {
      type: "tool.run",
      payload: toolRunPayload(),
      workspaceId: fixtures.workspaceId,
      createdBy: fixtures.userId,
    });
    const ping = await enqueue(testDb.db, bus, {
      workspaceId: fixtures.workspaceId,
      createdBy: fixtures.userId,
    });
    // A queued job whose cancel was asked for is not waiting any more.
    const cancelled = await enqueue(testDb.db, bus, {
      workspaceId: fixtures.workspaceId,
      createdBy: fixtures.userId,
    });
    await testDb.db
      .update(jobs)
      .set({ cancelRequestedAt: new Date() })
      .where(eq(jobs.id, cancelled.id));

    const tracker = createCapacityTracker({
      db: testDb.db,
      bus,
      clock: systemClock,
      logger: createLogger({ level: "silent" }),
    });
    const detach = tracker.attach({ agents: () => [load(online.deviceId)] });
    await tracker.refresh();

    const capacity = DevicesCapacitySchema.parse(tracker.snapshot());
    await detach();
    expect(capacity.queued).toEqual({ producer: 1, render: 0, tool: 1 });
    expect(byId(capacity, revoked.deviceId)).toBeUndefined();
    expect(byId(capacity, online.deviceId)).toEqual({
      id: online.deviceId,
      name: "Mac mini",
      online: true,
      agentVersion: "0.9.0",
      cm: { version: "0.20.0" },
      classes: {
        producer: { slots: 1, busy: 0 },
        render: { slots: 0, busy: 0 },
        tool: { slots: 2, busy: 1 },
      },
      running: [
        { jobId: running.id, runId, label: "cm analyze", startedAt: startedAt.toISOString() },
      ],
    });
    expect(byId(capacity, offline.deviceId)).toEqual({
      id: offline.deviceId,
      name: "MacBook Pro",
      online: false,
      agentVersion: "0.8.0",
      cm: null,
      classes: {
        producer: { slots: 0, busy: 0 },
        render: { slots: 0, busy: 0 },
        tool: { slots: 0, busy: 0 },
      },
      running: [],
    });
    expect(ping.status).toBe("queued");
  });

  it("names a running research job by what it does", async () => {
    const mac = await pairDevice(testDb.db, fixtures.userId, "Research Mac");
    const bus = createEventBus();
    const startedAt = new Date("2026-12-04T11:00:00.000Z");
    const list = await enqueue(testDb.db, bus, {
      type: "research.run",
      payload: {
        workspaceId: fixtures.workspaceId,
        taskId: randomUUID(),
        tool: "cm.research.page",
        args: { scan: 50 },
        target: { kind: "profile", platform: "tiktok", handle: "blendmaker" },
      },
      workspaceId: fixtures.workspaceId,
      createdBy: fixtures.userId,
    });
    const extract = await enqueue(testDb.db, bus, {
      type: "research.run",
      payload: {
        workspaceId: fixtures.workspaceId,
        taskId: randomUUID(),
        tool: "cm.extract",
        args: { depth: "quick" },
        target: { kind: "url", url: "https://www.tiktok.com/@blendmaker/video/7301234567890" },
      },
      workspaceId: fixtures.workspaceId,
      createdBy: fixtures.userId,
    });
    await testDb.db
      .update(jobs)
      .set({ status: "running", claimedByDevice: mac.deviceId, startedAt })
      .where(eq(jobs.id, list.id));
    await testDb.db
      .update(jobs)
      .set({ status: "running", claimedByDevice: mac.deviceId, startedAt })
      .where(eq(jobs.id, extract.id));
    const tracker = createCapacityTracker({
      db: testDb.db,
      bus,
      clock: systemClock,
      logger: createLogger({ level: "silent" }),
    });
    const detach = tracker.attach({
      agents: () => [load(mac.deviceId, { jobTypes: ["research.run"] })],
    });
    await tracker.refresh();
    const capacity = DevicesCapacitySchema.parse(tracker.snapshot());
    await detach();
    expect(
      byId(capacity, mac.deviceId)
        ?.running.map((job) => job.label)
        .sort(),
    ).toEqual(["Extract a post", "List @blendmaker"]);
    expect(byId(capacity, mac.deviceId)?.running.every((job) => job.runId === null)).toBe(true);
  });

  it("counts a Mac able to run a research job only when it lists the tool", () => {
    const mac = load(randomUUID(), {
      jobTypes: ["research.run"],
      tools: ["cm.research.page"],
    });
    const job = (tool: string) => ({ type: "research.run" as const, payload: { tool } });
    expect(canRun(mac, job("cm.research.page"))).toBe(true);
    expect(canRun(mac, job("cm.extract"))).toBe(false);
    expect(canRun({ ...mac, tools: null }, job("cm.extract"))).toBe(true);
  });

  it("names a running job by its tool, review, skill or type", () => {
    expect(jobLabel("tool.run", { tool: "cm.research.page" })).toBe("cm research page");
    expect(jobLabel("studio.review")).toBe(STUDIO_REVIEW_LABEL);
    expect(jobLabel("studio.run_skill", { skill: "unfolded-script" })).toBe("unfolded-script");
    expect(jobLabel("producer.chat")).toBe("Chat turn");
    expect(jobLabel("research.run", { tool: "cm.research.page", handle: "blendmaker" })).toBe(
      "List @blendmaker",
    );
    expect(jobLabel("research.run", { tool: "cm.research.page" })).toBe("List a page");
    expect(jobLabel("research.run", { tool: "cm.extract", handle: null })).toBe("Extract a post");
    expect(jobLabel("research.run")).toBe("Research");
    expect(jobLabel("system.ping")).toBe("system.ping");
  });
});

describe("devices.capacity.changed", () => {
  function tracker(intervalMs: number) {
    const bus = createEventBus();
    const events: BusEventOf<"devices.capacity.changed">[] = [];
    bus.subscribe("devices.capacity.changed", (event) => {
      events.push(event);
    });
    const capacity = createCapacityTracker({
      db: testDb.db,
      bus,
      clock: systemClock,
      logger: createLogger({ level: "silent" }),
      minIntervalMs: intervalMs,
    });
    return { bus, events, capacity };
  }

  it("publishes nothing while no bridge is attached", async () => {
    const { events, capacity } = tracker(10);
    capacity.changed();
    await capacity.refresh();
    expect(events).toEqual([]);
  });

  it("publishes at once, then at most once per interval with the latest picture", async () => {
    const { events, capacity } = tracker(200);
    const device = await pairDevice(testDb.db, fixtures.userId);
    let agents = [load(device.deviceId, { free: credits(1, 2) })];
    const detach = capacity.attach({ agents: () => agents });
    try {
      // Attaching publishes the first picture.
      await vi.waitFor(() => expect(events).toHaveLength(1));
      agents = [load(device.deviceId, { free: credits(0, 0) })];
      capacity.changed();
      capacity.changed();
      capacity.changed();
      expect(events).toHaveLength(1);
      await vi.waitFor(() => expect(events).toHaveLength(2), { timeout: 2_000 });
      expect(byId(events[1]?.payload.capacity ?? { devices: [] }, device.deviceId)?.online).toBe(
        true,
      );
    } finally {
      await detach();
    }
    capacity.changed();
    await capacity.refresh();
    expect(events).toHaveLength(2);
  });

  it("follows the jobs on the bus while attached", async () => {
    const { bus, events, capacity } = tracker(10);
    const detach = capacity.attach({ agents: () => [] });
    try {
      await enqueue(testDb.db, bus, {
        workspaceId: fixtures.workspaceId,
        createdBy: fixtures.userId,
      });
      await vi.waitFor(() => expect(events.at(-1)?.payload.capacity.queued.producer).toBe(1));
    } finally {
      await detach();
    }
  });
});

describe("GET /api/devices/capacity", () => {
  it("answers the signed-in user with the picture the bridge gives", async () => {
    const device = await pairDevice(testDb.db, fixtures.userId, "Studio Mac");
    const tracker = createCapacityTracker({
      db: testDb.db,
      bus: createEventBus(),
      clock: systemClock,
      logger: createLogger({ level: "silent" }),
    });
    const detach = tracker.attach({ agents: () => [load(device.deviceId)] });
    await tracker.refresh();
    // Stands in for the bridge hub, which replaces the default reader's methods the same way.
    const bridge: RegisterModule = (app, deps) => {
      deps.capacity.snapshot = () => tracker.snapshot();
      deps.capacity.waitFor = (job) => tracker.waitFor(job);
      return app;
    };
    const test = createTestApp(testDb.db, { modules: [bridge] });
    const user = await insertUser(testDb.db);
    const { cookie } = await login(test.app, user.email);

    const response = await send(test.app, "GET", "/api/devices/capacity", { cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const capacity = DevicesCapacitySchema.parse(await response.json());
    expect(byId(capacity, device.deviceId)).toMatchObject({ online: true, name: "Studio Mac" });

    const anonymous = await send(test.app, "GET", "/api/devices/capacity");
    expect(anonymous.status).toBe(401);
    await detach();
  });

  it("answers the default reader without a bridge", async () => {
    const test = createTestApp(testDb.db);
    const user = await insertUser(testDb.db);
    const { cookie } = await login(test.app, user.email);
    const response = await send(test.app, "GET", "/api/devices/capacity", { cookie });
    expect(response.status).toBe(200);
    expect(DevicesCapacitySchema.parse(await response.json()).devices).toEqual([]);
  });
});

describe("capacity through the bridge", () => {
  it("follows hello, assign, complete and close", async () => {
    const server = await startBridgeServer(testDb.db);
    servers.push(server);
    const changed: BusEventOf<"devices.capacity.changed">[] = [];
    server.bus.subscribe("devices.capacity.changed", (event) => {
      changed.push(event);
    });
    const device = await pairDevice(testDb.db, fixtures.userId, "Mac mini");
    const agent = await FakeAgent.connect(server.port, { secret: device.secret });
    agents.push(agent);
    // The hub installed its tracker into the reader every module received.
    const snapshot = async () => {
      await server.hub.capacity.refresh();
      return byId(server.moduleDeps.capacity.snapshot(), device.deviceId);
    };

    await agent.hello({
      jobTypes: ["system.ping"],
      credits: { producer: 1, render: 0, tool: 0 },
      capabilities: {
        slots: { producer: 2, render: 0, tool: 1 },
        cm: { version: "0.20.0" },
        tools: ["cm.analyze"],
      },
    });
    // The hub published once when it started, so this one may wait out the one-second interval.
    await vi.waitFor(
      () =>
        expect(
          changed.some((event) => byId(event.payload.capacity, device.deviceId)?.online === true),
        ).toBe(true),
      { timeout: 3_000 },
    );
    expect(await snapshot()).toMatchObject({
      online: true,
      agentVersion: "0.1.0-test",
      cm: { version: "0.20.0" },
      classes: { producer: { slots: 2, busy: 0 }, tool: { slots: 1, busy: 0 } },
      running: [],
    });

    const job = await enqueue(testDb.db, server.bus, {
      workspaceId: fixtures.workspaceId,
      createdBy: fixtures.userId,
    });
    await agent.next("job.assign");
    expect(await snapshot()).toMatchObject({
      classes: { producer: { slots: 2, busy: 1 } },
      running: [{ jobId: job.id, runId: null, label: "system.ping" }],
    });

    agent.accept(job.id);
    agent.send({
      type: "job.complete",
      payload: {
        jobId: job.id,
        result: {
          agentVersion: "0.1.0-test",
          runtime: { node: "v24.0.0", platform: "darwin-arm64" },
          producerAvailable: true,
        },
      },
    });
    await agent.sync();
    expect(await snapshot()).toMatchObject({
      classes: { producer: { slots: 2, busy: 0 } },
      running: [],
    });

    await agent.close();
    await vi.waitFor(async () => expect((await snapshot())?.online).toBe(false));
  });

  it("falls back to the first credits as slots for an agent without capabilities", async () => {
    const server = await startBridgeServer(testDb.db);
    servers.push(server);
    const device = await pairDevice(testDb.db, fixtures.userId);
    const agent = await FakeAgent.connect(server.port, { secret: device.secret });
    agents.push(agent);
    await agent.hello({ jobTypes: ["system.ping"], credits: { producer: 3, render: 1, tool: 0 } });
    await server.hub.capacity.refresh();
    const capacity = byId(server.moduleDeps.capacity.snapshot(), device.deviceId);
    expect(capacity).toMatchObject({
      online: true,
      cm: null,
      classes: { producer: { slots: 3 }, render: { slots: 1 }, tool: { slots: 0 } },
    });
  });
});
