import { scheduledTasks } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestApp,
  errorCode,
  insertUser,
  insertWorkspace,
  login,
  send,
  type TestApp,
} from "./support";

let testDb: TestDb;
let h: TestApp;
let cookie: string;
let userId: string;

beforeAll(async () => {
  testDb = await createTestDb();
  h = createTestApp(testDb.db);
  const user = await insertUser(testDb.db);
  userId = user.id;
  ({ cookie } = await login(h.app, user.email));
});

afterAll(async () => {
  await testDb.drop();
});

const NICHE = {
  statement: "3D explainers of how machines work",
  keywords: ["how it works", "cutaway"],
  topics: ["engines", "tunnels"],
  audience: "Curious adults",
  exclusions: ["unboxing"],
};

describe("a workspace's niche", () => {
  it("is empty until saved, then replaced whole", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    const path = `/api/workspaces/${workspaceId}/niche`;

    const empty = await send(h.app, "GET", path, { cookie });
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({
      workspaceId,
      statement: null,
      keywords: [],
      topics: [],
      audience: null,
      exclusions: [],
      updatedBy: null,
      updatedAt: null,
    });

    const put = await send(h.app, "PUT", path, { cookie, body: NICHE });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ ...NICHE, workspaceId, updatedBy: userId });

    const replaced = await send(h.app, "PUT", path, {
      cookie,
      body: { ...NICHE, keywords: [], audience: null },
    });
    expect(await replaced.json()).toMatchObject({ keywords: [], audience: null });
    expect(await (await send(h.app, "GET", path, { cookie })).json()).toMatchObject({
      keywords: [],
      topics: ["engines", "tunnels"],
    });
  });

  it("queues one debounced recompute of the workspace's relevance", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    const path = `/api/workspaces/${workspaceId}/niche`;
    await send(h.app, "PUT", path, { cookie, body: NICHE });
    await send(h.app, "PUT", path, { cookie, body: { ...NICHE, topics: ["aircraft"] } });
    const tasks = await testDb.db
      .select()
      .from(scheduledTasks)
      .where(eq(scheduledTasks.dedupeKey, `research.recompute:${workspaceId}`));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ kind: "research.recompute", payload: { workspaceId } });
  });

  it("refuses invalid lists, archived and unknown workspaces", async () => {
    const workspaceId = await insertWorkspace(testDb.db, { createdBy: userId });
    const path = `/api/workspaces/${workspaceId}/niche`;
    const dupes = await send(h.app, "PUT", path, {
      cookie,
      body: { ...NICHE, keywords: ["a", "A"] },
    });
    expect(dupes.status).toBe(400);
    expect(await errorCode(dupes)).toBe("validation_failed");

    const archived = await insertWorkspace(testDb.db, { createdBy: userId, status: "archived" });
    const refused = await send(h.app, "PUT", `/api/workspaces/${archived}/niche`, {
      cookie,
      body: NICHE,
    });
    expect(refused.status).toBe(409);

    const unknown = "00000000-0000-4000-8000-000000000000";
    expect((await send(h.app, "GET", `/api/workspaces/${unknown}/niche`, { cookie })).status).toBe(
      404,
    );
    expect((await send(h.app, "GET", path)).status).toBe(401);
  });
});
