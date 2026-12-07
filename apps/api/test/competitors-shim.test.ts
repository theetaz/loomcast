import { randomUUID } from "node:crypto";
import { type Competitor, CompetitorScanSchema, CompetitorSchema } from "@loomcast/contracts";
import { competitorScans, researchAccounts } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  call,
  createPipelineHarness,
  insertWorkspace,
  type PipelineHarness,
} from "./pipeline-support";

let h: PipelineHarness;

beforeAll(async () => {
  h = await createPipelineHarness();
});

afterAll(async () => {
  await h.close();
});

async function follow(workspaceId: string, url: string): Promise<Competitor> {
  const response = await call(h, "POST", `/api/workspaces/${workspaceId}/competitors`, { url });
  expect(response.status, await response.clone().text()).toBe(201);
  return CompetitorSchema.parse(await response.json());
}

async function pageRow(id: string | null) {
  const [row] = await h.db
    .select()
    .from(researchAccounts)
    .where(eq(researchAccounts.id, id ?? ""));
  if (row === undefined) throw new Error("no research page");
  return row;
}

describe("competitors served from research pages", () => {
  it("follow a competitor as an active research page the hourly refresh lists", async () => {
    const workspaceId = await insertWorkspace(h);
    const nasa = await follow(workspaceId, "https://instagram.com/NASA");
    expect(nasa.researchPageId).not.toBeNull();
    expect(await pageRow(nasa.researchPageId)).toMatchObject({
      workspaceId,
      platform: "instagram",
      handle: "nasa",
      competitorId: nasa.id,
      status: "active",
      source: "competitor",
      refreshCadence: "weekly",
    });
    expect((await pageRow(nasa.researchPageId)).nextRefreshAt).not.toBeNull();
    const got = await call(h, "GET", `/api/competitors/${nasa.id}`);
    expect(CompetitorSchema.parse(await got.json()).researchPageId).toBe(nasa.researchPageId);
    const listed = await call(h, "GET", `/api/workspaces/${workspaceId}/competitors`);
    const { items } = (await listed.json()) as { items: Competitor[] };
    expect(items.map((item) => item.researchPageId)).toEqual([nasa.researchPageId]);

    // A page the workspace only had as a suggestion is linked and followed.
    const [suggested] = await h.db
      .insert(researchAccounts)
      .values({
        workspaceId,
        platform: "threads",
        handle: "mildly.elsewhere",
        source: "discovered",
        status: "suggested",
      })
      .returning();
    const threads = await follow(workspaceId, "https://www.threads.net/@mildly.elsewhere");
    expect(threads.researchPageId).toBe(suggested?.id);
    expect(await pageRow(suggested?.id ?? null)).toMatchObject({
      status: "active",
      source: "competitor",
      competitorId: threads.id,
    });
  });

  it("keep the page's notes with the competitor's, and archive the page with the competitor", async () => {
    const workspaceId = await insertWorkspace(h);
    const nasa = await follow(workspaceId, "nasa");
    const updated = await call(h, "PATCH", `/api/competitors/${nasa.id}`, {
      notes: "Space footage",
    });
    expect(updated.status).toBe(200);
    expect((await pageRow(nasa.researchPageId)).notes).toBe("Space footage");

    expect((await call(h, "DELETE", `/api/competitors/${nasa.id}`)).status).toBe(204);
    expect(await pageRow(nasa.researchPageId)).toMatchObject({
      status: "archived",
      nextRefreshAt: null,
    });
    // Following it again follows the same page again, with what it measured.
    const again = await follow(workspaceId, "nasa");
    expect(again.researchPageId).toBe(nasa.researchPageId);
    expect(await pageRow(again.researchPageId)).toMatchObject({
      status: "active",
      competitorId: again.id,
    });
  });

  it("answer a new scan with 409 moved_to_research", async () => {
    const workspaceId = await insertWorkspace(h);
    const nasa = await follow(workspaceId, "nasa");
    const response = await call(h, "POST", `/api/competitors/${nasa.id}/scans`, {});
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string; details: unknown } };
    expect(body.error).toMatchObject({
      code: "conflict",
      details: { reason: "moved_to_research", researchPageId: nasa.researchPageId },
    });
    expect((await call(h, "POST", `/api/competitors/${randomUUID()}/scans`, {})).status).toBe(404);
    expect(
      await h.db.select().from(competitorScans).where(eq(competitorScans.competitorId, nasa.id)),
    ).toEqual([]);
  });

  it("still read old scans and their reports", async () => {
    const workspaceId = await insertWorkspace(h);
    const nasa = await follow(workspaceId, "nasa");
    const report = await h.deps.kb.create(
      workspaceId,
      { kind: "note", title: "@nasa report", bodyMd: "# What works" },
      { kind: "user", id: h.userId, userId: h.userId, via: "ui" },
    );
    const [scan] = await h.db
      .insert(competitorScans)
      .values({
        workspaceId,
        competitorId: nasa.id,
        status: "done",
        source: "links",
        topN: 1,
        reportEntryId: report?.id ?? null,
        createdBy: h.userId,
        finishedAt: new Date(),
      })
      .returning();
    const read = await call(h, "GET", `/api/competitor-scans/${scan?.id}`);
    expect(read.status).toBe(200);
    expect(CompetitorScanSchema.parse(await read.json())).toMatchObject({
      status: "done",
      reportEntryId: report?.id,
    });
    const got = CompetitorSchema.parse(
      await (await call(h, "GET", `/api/competitors/${nasa.id}`)).json(),
    );
    expect(got).toMatchObject({
      latestReportEntryId: report?.id,
      latestScan: { id: scan?.id, status: "done" },
      researchPageId: nasa.researchPageId,
    });
  });
});
