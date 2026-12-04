import { randomUUID } from "node:crypto";
import {
  ProgressListOutputSchema,
  type ProgressReportInput,
  ProgressReportOutputSchema,
  ProgressReportSchema,
} from "@loomcast/contracts";
import { contentItems } from "@loomcast/db";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { progressServiceFor } from "../src/modules/progress";
import {
  connectClient,
  issueJobToken,
  issueToken,
  type McpTestServer,
  startMcpTestServer,
} from "./mcp-support";
import {
  call,
  createPipelineHarness,
  eventsOf,
  insertAsset,
  insertItem,
  insertWorkspace,
  type PipelineHarness,
} from "./pipeline-support";

let h: PipelineHarness;
let workspaceId: string;
let otherWorkspaceId: string;

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
  otherWorkspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h?.close();
});

const at = "2026-11-24T10:00:00.000Z";

function report(itemId: string, overrides: Partial<ProgressReportInput> = {}) {
  return ProgressReportSchema.parse({
    itemId,
    source: "content-machine",
    path: `brands/unfolded/content/${itemId.slice(0, 8)}`,
    style: "build-ladder",
    steps: [
      { key: "idea", status: "done" },
      { key: "research", status: "done", skill: "unfolded-explainer-reel" },
      { key: "script", status: "active", tool: "cm say" },
    ],
    revision: 1,
    reportedAt: at,
    ...overrides,
  });
}

describe("progress service", () => {
  it("stores a report, fills in the missing steps and works out the stage", async () => {
    const { itemId } = await insertItem(h, { workspaceId, title: "How a QR code works" });
    const progress = progressServiceFor(h.deps);
    const before = eventsOf(h.live, "content.progress.updated").length;

    const [result] = await progress.report(workspaceId, [report(itemId)]);
    expect(result).toEqual({ itemId, outcome: "stored", revision: 1 });

    const stored = await progress.get(itemId);
    expect(stored?.title).toBe("How a QR code works");
    expect(stored?.itemState).toBe("idea");
    expect(stored?.steps.map((step) => step.key)).toEqual([
      "idea",
      "research",
      "script",
      "voice",
      "visuals",
      "render",
      "checks",
      "ready",
      "scheduled",
      "published",
    ]);
    expect(stored?.steps[3]?.status).toBe("pending");
    expect(stored?.stage).toBe("script");
    expect(stored?.health).toBe("active");
    expect(eventsOf(h.live, "content.progress.updated")).toHaveLength(before + 1);
  });

  it("ignores an older revision, reports an identical one as unchanged and stores a newer one", async () => {
    const { itemId } = await insertItem(h, { workspaceId });
    const progress = progressServiceFor(h.deps);
    await progress.report(workspaceId, [report(itemId, { revision: 5 })]);

    const [same] = await progress.report(workspaceId, [report(itemId, { revision: 5 })]);
    expect(same?.outcome).toBe("unchanged");
    const [older] = await progress.report(workspaceId, [
      report(itemId, { revision: 4, style: "other" }),
    ]);
    expect(older).toEqual({ itemId, outcome: "stale", revision: 5 });

    const failing = report(itemId, {
      revision: 6,
      steps: [
        { key: "idea", status: "done" },
        { key: "research", status: "failed", error: "No source for the top speed" },
      ],
    });
    const [newer] = await progress.report(workspaceId, [failing]);
    expect(newer).toEqual({ itemId, outcome: "stored", revision: 6 });
    const stored = await progress.get(itemId);
    expect(stored?.stage).toBe("research");
    expect(stored?.health).toBe("failed");
    expect(stored?.style).toBe("build-ladder");
  });

  it("refuses items of another workspace and previews that are not ready assets of the item", async () => {
    const { itemId } = await insertItem(h, { workspaceId });
    const { itemId: foreignItem } = await insertItem(h, { workspaceId: otherWorkspaceId });
    const pending = await insertAsset(h.db, {
      workspaceId,
      itemId,
      kind: "poster",
      status: "pending",
    });
    const otherItemsPoster = await insertAsset(h.db, {
      workspaceId: otherWorkspaceId,
      itemId: foreignItem,
      kind: "poster",
    });
    const poster = await insertAsset(h.db, { workspaceId, itemId, kind: "poster" });
    const progress = progressServiceFor(h.deps);

    const results = await progress.report(workspaceId, [
      report(foreignItem),
      report(randomUUID()),
      report(itemId, { previewAssetId: pending }),
      report(itemId, { previewAssetId: otherItemsPoster }),
      report(itemId, { previewAssetId: poster }),
    ]);
    expect(results.map((result) => result.outcome)).toEqual([
      "not_found",
      "not_found",
      "invalid_preview",
      "invalid_preview",
      "stored",
    ]);
    expect((await progress.get(itemId))?.previewAssetId).toBe(poster);
    expect(await progress.get(foreignItem)).toBeNull();
  });

  it("does nothing when the done steps cover everything", async () => {
    const { itemId } = await insertItem(h, { workspaceId });
    const progress = progressServiceFor(h.deps);
    const steps = (
      [
        "idea",
        "research",
        "script",
        "voice",
        "visuals",
        "render",
        "checks",
        "ready",
        "scheduled",
      ] as const
    ).map((key) => ({ key, status: key === "voice" ? "skipped" : "done" }) as const);
    await progress.report(workspaceId, [
      report(itemId, { steps: [...steps, { key: "published", status: "done" }] }),
    ]);
    const stored = await progress.get(itemId);
    expect(stored?.stage).toBe("published");
    expect(stored?.health).toBe("done");
  });
});

describe("progress after a review", () => {
  function decide(
    itemId: string,
    versionId: string,
    decision: "approve" | "reject" | "request_changes",
  ) {
    return call(h, "POST", `/api/content/${itemId}/reviews`, {
      versionId,
      decision,
      ...(decision === "request_changes"
        ? { comment: "Open on the falling toast.", enqueueRevision: false }
        : {}),
    });
  }

  /** A reported item in review, its report saying the video is ready. */
  async function reportedInReview(workspace = workspaceId) {
    const inserted = await insertItem(h, {
      workspaceId: workspace,
      state: "review",
      level: "render",
    });
    const done = ["idea", "research", "script", "voice", "visuals", "render", "checks"] as const;
    const steps: ProgressReportInput["steps"] = [
      ...done.map((key) => ({ key, status: "done" as const })),
      { key: "ready", status: "active" },
    ];
    await progressServiceFor(h.deps).report(workspace, [report(inserted.itemId, { steps })]);
    return inserted;
  }

  const updatesOf = (itemId: string) =>
    eventsOf(h.live, "content.progress.updated").filter(
      (event) => event.payload.progress.itemId === itemId,
    );

  it("moves a sent-back item to the script, idle, with the note, and keeps the steps", async () => {
    const { itemId, versionId } = await reportedInReview();
    const progress = progressServiceFor(h.deps);
    const before = await progress.get(itemId);
    expect(before?.stage).toBe("ready");
    expect(before?.changesRequested).toBeNull();

    const response = await decide(itemId, versionId, "request_changes");
    expect(response.status).toBe(201);
    const { review } = (await response.json()) as { review: { id: string; createdAt: string } };

    const after = await progress.get(itemId);
    expect(after).toMatchObject({
      itemState: "script",
      stage: "script",
      health: "idle",
      changesRequested: {
        reviewId: review.id,
        comment: "Open on the falling toast.",
        requestedAt: review.createdAt,
      },
    });
    expect(after?.steps).toEqual(before?.steps);
    const listed = (await progress.list(workspaceId)).find((item) => item.itemId === itemId);
    expect(listed).toEqual(after);
  });

  it("publishes the fresh progress when a reported item is sent back", async () => {
    const { itemId, versionId } = await reportedInReview();
    expect((await decide(itemId, versionId, "request_changes")).status).toBe(201);
    const [event] = await vi.waitFor(() => {
      const events = updatesOf(itemId).filter(
        (update) => update.payload.progress.changesRequested !== null,
      );
      expect(events).toHaveLength(1);
      return events;
    });
    expect(event?.payload.progress.stage).toBe("script");
  });

  it("publishes nothing for an item without a report", async () => {
    const { itemId, versionId } = await insertItem(h, {
      workspaceId,
      state: "review",
      level: "render",
    });
    expect((await decide(itemId, versionId, "request_changes")).status).toBe(201);
    // The listener's own work, awaited here, so the check does not race it.
    await progressServiceFor(h.deps).reviewed({ itemId, decision: "request_changes" });
    expect(updatesOf(itemId)).toEqual([]);
  });

  it("clears the flag with a newer report", async () => {
    const { itemId, versionId } = await reportedInReview();
    expect((await decide(itemId, versionId, "request_changes")).status).toBe(201);
    const progress = progressServiceFor(h.deps);
    expect((await progress.get(itemId))?.changesRequested).not.toBeNull();

    const [stored] = await progress.report(workspaceId, [
      report(itemId, { revision: 2, steps: [{ key: "script", status: "active" }] }),
    ]);
    expect(stored?.outcome).toBe("stored");
    const after = await progress.get(itemId);
    expect(after?.changesRequested).toBeNull();
    expect(after?.stage).toBe("script");
    expect(after?.health).toBe("active");
  });

  it("clears the flag once the item leaves the script", async () => {
    const { itemId, versionId } = await reportedInReview();
    expect((await decide(itemId, versionId, "request_changes")).status).toBe(201);
    await h.db.update(contentItems).set({ state: "voice" }).where(eq(contentItems.id, itemId));
    const after = await progressServiceFor(h.deps).get(itemId);
    expect(after?.changesRequested).toBeNull();
    expect(after?.stage).toBe("ready");
  });

  it("never flags an approved or rejected item", async () => {
    const progress = progressServiceFor(h.deps);
    for (const decision of ["approve", "reject"] as const) {
      const { itemId, versionId } = await reportedInReview();
      const updates = updatesOf(itemId).length;
      expect((await decide(itemId, versionId, decision)).status).toBe(201);
      const after = await progress.get(itemId);
      expect(after?.changesRequested).toBeNull();
      expect(after?.stage).toBe("ready");
      expect(updatesOf(itemId)).toHaveLength(updates);
    }
  });
});

describe("progress routes", () => {
  it("lists a workspace's progress, newest first, and reads one item", async () => {
    const workspace = await insertWorkspace(h);
    const first = await insertItem(h, { workspaceId: workspace, title: "First" });
    const second = await insertItem(h, { workspaceId: workspace, title: "Second" });
    const progress = progressServiceFor(h.deps);
    await progress.report(workspace, [report(first.itemId)]);
    await progress.report(workspace, [report(second.itemId)]);

    const list = await call(h, "GET", `/api/workspaces/${workspace}/progress`);
    expect(list.status).toBe(200);
    const body = (await list.json()) as { items: { title: string }[] };
    expect(body.items.map((item) => item.title)).toEqual(["Second", "First"]);

    const one = await call(h, "GET", `/api/content/${first.itemId}/progress`);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { path: string }).path).toContain("brands/unfolded/content/");
  });

  it("answers 404 for an unknown workspace or an item without progress", async () => {
    expect((await call(h, "GET", `/api/workspaces/${randomUUID()}/progress`)).status).toBe(404);
    const { itemId } = await insertItem(h, { workspaceId });
    expect((await call(h, "GET", `/api/content/${itemId}/progress`)).status).toBe(404);
  });

  it("needs a session", async () => {
    const response = await h.t.app.request(`/api/workspaces/${workspaceId}/progress`);
    expect(response.status).toBe(401);
  });
});

describe("progress MCP tools", () => {
  let server: McpTestServer;
  let writer: Client;
  let reader: Client;

  beforeAll(async () => {
    server = await startMcpTestServer(h.db);
    writer = await connectClient(
      server.url,
      (await issueToken(server.deps, h.userId, ["mcp:read", "mcp:write"])).secret,
    );
    reader = await connectClient(
      server.url,
      (await issueToken(server.deps, h.userId, ["mcp:read"])).secret,
    );
  });

  afterAll(async () => {
    await writer?.close();
    await reader?.close();
    await server?.close();
  });

  it("reports and lists progress for a workspace named by its id", async () => {
    const workspace = await insertWorkspace(h);
    const { itemId } = await insertItem(h, { workspaceId: workspace });
    const reported = await writer.callTool({
      name: "progress.report",
      arguments: {
        workspace,
        items: [{ ...report(itemId), steps: [{ key: "idea", status: "done" }] }],
      },
    });
    expect(reported.isError).toBeFalsy();
    expect(ProgressReportOutputSchema.parse(reported.structuredContent).results).toEqual([
      { itemId, outcome: "stored", revision: 1 },
    ]);

    const listed = await reader.callTool({ name: "progress.list", arguments: { workspace } });
    const items = ProgressListOutputSchema.parse(listed.structuredContent).items;
    expect(items.map((item) => [item.itemId, item.stage])).toEqual([[itemId, "idea"]]);
  });

  it("refuses a report from a read-only token or a job token", async () => {
    const { itemId } = await insertItem(h, { workspaceId });
    const args = { workspace: workspaceId, items: [report(itemId)] };
    const readOnly = await reader.callTool({ name: "progress.report", arguments: args });
    expect(readOnly.isError).toBe(true);

    const issued = await issueJobToken(h.db, {
      userId: h.userId,
      workspaceId,
      scopes: ["mcp:read", "mcp:write"],
    });
    const job = await connectClient(server.url, issued.secret);
    try {
      const refused = await job.callTool({ name: "progress.report", arguments: args });
      expect(refused.isError).toBe(true);
    } finally {
      await job.close();
    }
  });

  it("does not show another workspace's item through progress.get", async () => {
    const { itemId } = await insertItem(h, { workspaceId: otherWorkspaceId });
    await progressServiceFor(h.deps).report(otherWorkspaceId, [report(itemId)]);
    const result = await reader.callTool({
      name: "progress.get",
      arguments: { workspace: workspaceId, itemId },
    });
    expect(result.structuredContent).toEqual({ progress: null });
  });
});
