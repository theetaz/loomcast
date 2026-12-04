import { KbCompetitorReportPayloadSchema } from "@loomcast/contracts";
import { jobs, kbEntries, researchScans, researchTasks, researchVideos } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { transaction } from "../src/lib/db";
import { createLogger } from "../src/lib/logger";
import { createKbCompetitorReportHooks } from "../src/modules/jobs/handlers/kb-competitor-report";
import { createResearchRunHooks } from "../src/modules/jobs/handlers/research-run";
import type { JobTypeHooks } from "../src/modules/jobs/hooks";
import { toJobSummary } from "../src/modules/jobs/service";
import {
  intelFor,
  jobToken,
  type ResearchHarness,
  researchHarness,
  tiktokListing,
} from "./research-support";

let testDb: TestDb;
let h: ResearchHarness;
let runHooks: JobTypeHooks;
let reportHooks: JobTypeHooks;
let from = 20_000;

const RESULT = { summary: "Done", data: {}, cmVersion: "0.21.0", warnings: [] };
const REPORT = {
  reportMd: "# What works\n\nOne problem per beat.",
  insights: {
    positioning: "Machines explained.",
    topics: ["tunnels"],
    hookPatterns: ["if-you"],
    formats: ["3D explainer"],
    lengthAndPacing: "About 70 s, fast cuts.",
    whatWorks: ["Show the failure on the machine."],
    opportunities: [],
    recommendations: ["Try a build ladder."],
  },
};

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
  runHooks = createResearchRunHooks({
    db: testDb.db,
    bus: h.bus,
    clock: h.clock,
    logger: createLogger({ level: "silent" }),
    assets: h.deps.assets,
    research: () => h.research,
  });
  reportHooks = createKbCompetitorReportHooks({ db: testDb.db, bus: h.bus });
});

afterAll(async () => {
  await testDb.drop();
});

async function jobRow(id: string | null) {
  const [row] = await testDb.db
    .select()
    .from(jobs)
    .where(eq(jobs.id, id ?? ""));
  if (row === undefined) throw new Error("no job");
  return row;
}

async function scanRow(id: string) {
  const [row] = await testDb.db.select().from(researchScans).where(eq(researchScans.id, id));
  if (row === undefined) throw new Error("no scan");
  return row;
}

/** Ends a task's job well, as the agent's job.complete would. */
async function succeed(taskId: string) {
  const [task] = await testDb.db.select().from(researchTasks).where(eq(researchTasks.id, taskId));
  const job = await jobRow(task?.jobId ?? null);
  await transaction(
    testDb.db,
    (tx) => runHooks.onSucceeded?.(tx, job, RESULT) ?? Promise.resolve(),
  );
}

/** Fails a task's job with a kind that is never retried. */
async function fail(taskId: string) {
  const [task] = await testDb.db.select().from(researchTasks).where(eq(researchTasks.id, taskId));
  const [row] = await testDb.db
    .update(jobs)
    .set({
      status: "failed",
      error: { code: "too_long", message: "Over 15 min.", retryable: false },
    })
    .where(eq(jobs.id, task?.jobId ?? ""))
    .returning();
  if (row !== undefined) await runHooks.onStatusChanged?.(toJobSummary(row));
}

/** A TikTok page with a scan whose listing came in: four posts, two of them breakouts. */
async function listedScan(topN = 2) {
  from += 10;
  const handle = `scan${from}`;
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `@${handle}`, platform: "tiktok" },
    h.actor,
  );
  const pageId = added?.page.id ?? "";
  // The page's first listing is not part of the scan: end it first.
  const [first] = await testDb.db
    .select()
    .from(researchTasks)
    .where(eq(researchTasks.accountId, pageId));
  await succeed(first?.id ?? "");
  const scan = await h.research.scans.create(pageId, { topN }, h.actor);
  if (scan === null) throw new Error("no scan");
  expect(scan).toMatchObject({
    kind: "scan",
    status: "listing",
    requested: { topN, depth: "full" },
  });
  const [list] = await testDb.db
    .select()
    .from(researchTasks)
    .where(and(eq(researchTasks.scanId, scan.id), eq(researchTasks.kind, "list")));
  if (list === undefined) throw new Error("no list task");
  await h.research.ingest.listing(
    list.id,
    tiktokListing(4, {
      handle,
      from,
      views: (n) => (n === from ? 90_000 : n === from + 1 ? 50_000 : 10_000),
    }),
    jobToken(h.userId, list.jobId),
  );
  await succeed(list.id);
  const extracts = await testDb.db
    .select()
    .from(researchTasks)
    .where(and(eq(researchTasks.scanId, scan.id), eq(researchTasks.kind, "extract")));
  return { scanId: scan.id, pageId, extracts };
}

async function extractWell(taskId: string) {
  const [task] = await testDb.db.select().from(researchTasks).where(eq(researchTasks.id, taskId));
  const [post] = await testDb.db
    .select()
    .from(researchVideos)
    .where(eq(researchVideos.id, task?.videoId ?? ""));
  if (task === undefined || post === undefined) throw new Error("no task");
  await h.research.ingest.intel(task.id, intelFor(post), jobToken(h.userId, task.jobId));
  await succeed(task.id);
}

describe("scanning a page", () => {
  it("lists, extracts the top posts by outlier, then writes the report from stored rows", async () => {
    const { scanId, extracts } = await listedScan(2);
    expect(await scanRow(scanId)).toMatchObject({
      status: "extracting",
      counts: { listed: 4, picked: 2, extracted: 0, failed: 0 },
    });
    const picked = await testDb.db
      .select({ views: researchVideos.views })
      .from(researchVideos)
      .innerJoin(researchTasks, eq(researchTasks.videoId, researchVideos.id))
      .where(eq(researchTasks.scanId, scanId));
    expect(picked.map((p) => p.views).sort()).toEqual([50_000, 90_000]);

    await extractWell(extracts[0]?.id ?? "");
    expect(await scanRow(scanId)).toMatchObject({ status: "extracting", counts: { extracted: 1 } });
    await extractWell(extracts[1]?.id ?? "");
    const reporting = await scanRow(scanId);
    expect(reporting).toMatchObject({ status: "reporting", counts: { extracted: 2, failed: 0 } });

    // Another task ending at the same time (the scan is re-derived again) queues no second report.
    await transaction(testDb.db, (tx) => h.research.scans.advance(tx, scanId));
    const reports = await testDb.db
      .select()
      .from(jobs)
      .where(eq(jobs.idempotencyKey, `research.scan:${scanId}:report`));
    expect(reports).toHaveLength(1);
    const report = await jobRow(reporting.reportJobId);
    const payload = KbCompetitorReportPayloadSchema.parse(report.payload);
    expect(payload).toMatchObject({
      scanId,
      competitor: { platform: "tiktok" },
      failedVideos: 0,
    });
    expect(
      payload.videos.map((video) => [video.rank, video.entryId, video.analysis.hook.text]),
    ).toEqual([
      [1, null, "If you dig a hole sideways"],
      [2, null, "If you dig a hole sideways"],
    ]);

    await transaction(
      testDb.db,
      (tx) => reportHooks.onSucceeded?.(tx, report, REPORT) ?? Promise.resolve(),
    );
    const done = await scanRow(scanId);
    expect(done).toMatchObject({ status: "done" });
    const [entry] = await testDb.db
      .select()
      .from(kbEntries)
      .where(eq(kbEntries.id, done.reportEntryId ?? ""));
    expect(entry).toMatchObject({
      kind: "note",
      tags: expect.arrayContaining(["research", "competitor-report"]),
    });
    expect((await h.research.pages.detail(done.accountId))?.latestReportEntryId).toBe(entry?.id);
  });

  it("is partial when some extractions failed, and failed when none came in", async () => {
    const partial = await listedScan(2);
    await extractWell(partial.extracts[0]?.id ?? "");
    await fail(partial.extracts[1]?.id ?? "");
    const reporting = await scanRow(partial.scanId);
    expect(reporting).toMatchObject({ status: "reporting", counts: { extracted: 1, failed: 1 } });
    const report = await jobRow(reporting.reportJobId);
    await transaction(
      testDb.db,
      (tx) => reportHooks.onSucceeded?.(tx, report, REPORT) ?? Promise.resolve(),
    );
    expect((await scanRow(partial.scanId)).status).toBe("partial");

    const none = await listedScan(1);
    await fail(none.extracts[0]?.id ?? "");
    expect(await scanRow(none.scanId)).toMatchObject({
      status: "failed",
      error: { code: "no_extractions" },
    });
  });

  it("allows one active scan per page and cancels a scan's tasks", async () => {
    const { scanId, pageId, extracts } = await listedScan(2);
    await expect(h.research.scans.create(pageId, {}, h.actor)).rejects.toMatchObject({
      status: 409,
      details: { reason: "scan_in_progress" },
    });
    const cancelled = await h.research.scans.cancel(scanId, h.actor);
    expect(cancelled).toMatchObject({ status: "cancelled" });
    const tasks = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.scanId, scanId));
    expect(tasks.filter((t) => t.kind === "extract").map((t) => t.status)).toEqual([
      "cancelled",
      "cancelled",
    ]);
    expect(extracts).toHaveLength(2);
    // A new scan may start once it ended.
    expect(await h.research.scans.create(pageId, {}, h.actor)).toMatchObject({ status: "listing" });
  });

  it("extracts exactly the pasted links, and needs them on Facebook", async () => {
    from += 10;
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "@linked", platform: "tiktok" },
      h.actor,
    );
    const url = `https://www.tiktok.com/@linked/video/73${String(from).padStart(17, "0")}`;
    const scan = await h.research.scans.create(
      added?.page.id ?? "",
      { links: [url], depth: "quick" },
      h.actor,
    );
    expect(scan).toMatchObject({
      status: "extracting",
      counts: { picked: 1 },
      requested: { links: [url], depth: "quick" },
    });
    const detail = await h.research.scans.get(scan?.id ?? "");
    expect(detail?.tasks.map((task) => task.kind)).toEqual(["extract"]);

    const facebook = await h.research.pages.add(
      h.workspaceId,
      { input: "@realeng", platform: "facebook" },
      h.actor,
    );
    await expect(
      h.research.scans.create(facebook?.page.id ?? "", {}, h.actor),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      h.research.scans.create(
        facebook?.page.id ?? "",
        { links: ["https://www.tiktok.com/@x/video/1"] },
        h.actor,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("refreshes a page: a listing and no report", async () => {
    from += 10;
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "@refreshed", platform: "youtube" },
      h.actor,
    );
    const [first] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.accountId, added?.page.id ?? ""));
    await succeed(first?.id ?? "");
    const scan = await h.research.scans.refresh(added?.page.id ?? "", h.actor);
    const [list] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.scanId, scan?.id ?? ""));
    await succeed(list?.id ?? "");
    expect(await scanRow(scan?.id ?? "")).toMatchObject({
      kind: "refresh",
      status: "done",
      reportJobId: null,
    });
  });
});
