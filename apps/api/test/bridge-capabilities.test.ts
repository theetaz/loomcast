import { randomUUID } from "node:crypto";
import type { AgentCapabilities } from "@loomcast/contracts";
import { jobs } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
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

async function setup(capabilities?: AgentCapabilities) {
  const server = await startBridgeServer(testDb.db);
  servers.push(server);
  const device = await pairDevice(testDb.db, fixtures.userId);
  const agent = await FakeAgent.connect(server.port, { secret: device.secret });
  agents.push(agent);
  await agent.hello({
    jobTypes: ["tool.run"],
    credits: { producer: 0, render: 0, tool: 1 },
    ...(capabilities === undefined ? {} : { capabilities }),
  });
  return { server, agent };
}

function queueAnalysis(server: BridgeServer, tool = "cm.analyze") {
  return enqueue(testDb.db, server.bus, {
    type: "tool.run",
    payload: {
      workspaceId: fixtures.workspaceId,
      studioProjectId: randomUUID(),
      runId: randomUUID(),
      tool,
      args: {},
      target: { kind: "url", url: "https://www.instagram.com/reel/DAbc123/" },
    },
    workspaceId: fixtures.workspaceId,
    createdBy: fixtures.userId,
  });
}

describe("hello capabilities", () => {
  it("still dispatches to an agent that reports no capabilities", async () => {
    const { server, agent } = await setup();
    const job = await queueAnalysis(server);
    const assign = await agent.next("job.assign");
    expect(assign.payload.job.id).toBe(job.id);
  });

  it("sends a tool run only to an agent that lists the tool", async () => {
    const { server, agent } = await setup({
      slots: { producer: 0, render: 0, tool: 1 },
      cm: { version: "0.20.0" },
      // The breakdown engine is missing: the agent leaves cm.analyze out.
      tools: ["cm.download", "cm.decode"],
    });
    await queueAnalysis(server, "cm.analyze");
    await server.hub.dispatcher.run();
    await agent.sync();
    expect(agent.all("job.assign")).toEqual([]);

    const download = await queueAnalysis(server, "cm.download");
    const assign = await agent.next("job.assign");
    expect(assign.payload.job.id).toBe(download.id);
  });

  it("sends a research job only to an agent that lists its tool", async () => {
    const server = await startBridgeServer(testDb.db);
    servers.push(server);
    const device = await pairDevice(testDb.db, fixtures.userId);
    const agent = await FakeAgent.connect(server.port, { secret: device.secret });
    agents.push(agent);
    await agent.hello({
      jobTypes: ["research.run"],
      credits: { producer: 0, render: 0, tool: 1 },
      capabilities: {
        slots: { producer: 0, render: 0, tool: 1 },
        cm: { version: "0.21.0" },
        // cm.extract was withdrawn (no WebP encoder); listing still works.
        tools: ["cm.research.page"],
      },
    });
    const research = (payload: Record<string, unknown>) =>
      enqueue(testDb.db, server.bus, {
        type: "research.run",
        payload: { workspaceId: fixtures.workspaceId, taskId: randomUUID(), ...payload },
        workspaceId: fixtures.workspaceId,
        createdBy: fixtures.userId,
      });
    await research({
      tool: "cm.extract",
      args: { depth: "quick" },
      target: { kind: "url", url: "https://www.tiktok.com/@blendmaker/video/7301234567890" },
    });
    await server.hub.dispatcher.run();
    await agent.sync();
    expect(agent.all("job.assign")).toEqual([]);

    const list = await research({
      tool: "cm.research.page",
      args: { scan: 50 },
      target: { kind: "profile", platform: "tiktok", handle: "blendmaker" },
    });
    const assign = await agent.next("job.assign");
    expect(assign.payload.job.id).toBe(list.id);
  });

  it("sends no tool run to an agent that lists no tools", async () => {
    const { server, agent } = await setup({
      slots: { producer: 0, render: 0, tool: 1 },
      cm: null,
      tools: [],
    });
    await queueAnalysis(server, "cm.download");
    await server.hub.dispatcher.run();
    await agent.sync();
    expect(agent.all("job.assign")).toEqual([]);
  });
});
