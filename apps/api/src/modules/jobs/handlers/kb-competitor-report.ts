import {
  type CompetitorPlatform,
  competitorTag,
  type JobError,
  KbCompetitorReportPayloadSchema,
  KbCompetitorReportResultSchema,
} from "@loomcast/contracts";
import { competitorScans, type Database, type JobRow, researchScans } from "@loomcast/db";
import { and, eq } from "drizzle-orm";
import { audit } from "../../../lib/audit";
import type { EventBus } from "../../../lib/bus";
import { afterCommit, type Transaction, transaction } from "../../../lib/db";
import { failReportingScan, finishScan, reportBody, scanError } from "../../competitors/progress";
import { createKbService, type KbActor } from "../../kb/service";
import { toResearchScan } from "../../research/scans";
import type { JobTypeHooks } from "../hooks";
import { createJobsService } from "../service";

/** The tag every competitor report carries, besides `competitor` and the competitor's own tag. */
export const COMPETITOR_REPORT_TAG = "competitor-report";

/**
 * `kb.competitor_report` side effects. Each applies only while the job is still the report job of
 * a scan that is `reporting`, so a cancelled scan never gets a late report:
 * - succeeded: the result is validated again, then written as a `note` entry (the report's
 *   markdown followed by the insights), and the scan becomes `done`, or `partial` when some videos
 *   could not be analysed. A result that fails the schema marks the scan `failed`;
 * - failed or cancelled: the scan becomes `failed` with the job's error.
 * A research scan's report (spec 12b) follows the same rules on `research_scans`, and its note is
 * a page report tagged `research` and `research:<platform>:<handle>`.
 */
export function createKbCompetitorReportHooks(deps: { db: Database; bus: EventBus }): JobTypeHooks {
  const { db, bus } = deps;
  const kb = createKbService({ db, bus, jobs: createJobsService({ db, bus }) });

  function reportActor(job: JobRow): KbActor {
    return job.claimedByDevice === null
      ? { kind: "user", id: job.createdBy, userId: job.createdBy, via: "producer" }
      : { kind: "device", id: job.claimedByDevice, userId: job.createdBy, via: "producer" };
  }

  /** Ends a research scan that is waiting for this report, and tells the web app. */
  async function endResearchScan(
    tx: Transaction,
    scanId: string,
    jobId: string,
    set: { status: "done" | "partial" | "failed"; reportEntryId?: string; error?: JobError },
  ) {
    const [scan] = await tx
      .update(researchScans)
      .set({ ...set, finishedAt: new Date() })
      .where(
        and(
          eq(researchScans.id, scanId),
          eq(researchScans.reportJobId, jobId),
          eq(researchScans.status, "reporting"),
        ),
      )
      .returning();
    if (scan === undefined) return;
    const mapped = toResearchScan(scan);
    afterCommit(tx, () =>
      bus.publish({ type: "research.scan.updated", payload: { scan: mapped } }),
    );
  }

  return {
    async onSucceeded(tx, job, result) {
      const payload = KbCompetitorReportPayloadSchema.safeParse(job.payload);
      if (!payload.success) {
        return;
      }
      const [scan] = await tx
        .select()
        .from(competitorScans)
        .where(eq(competitorScans.id, payload.data.scanId))
        .limit(1)
        .for("update");
      if (scan === undefined) {
        // A research scan's report (spec 12b): written from the stored intel of its posts.
        const parsed = KbCompetitorReportResultSchema.safeParse(result);
        if (!parsed.success) {
          await endResearchScan(tx, payload.data.scanId, job.id, {
            status: "failed",
            error: {
              code: "invalid_result",
              message: "The report did not match the expected shape.",
              retryable: true,
            },
          });
          return;
        }
        const { platform, handle } = payload.data.competitor;
        const date = (job.finishedAt ?? new Date()).toISOString().slice(0, 10);
        const [research] = await tx
          .select({ workspaceId: researchScans.workspaceId })
          .from(researchScans)
          .where(
            and(eq(researchScans.id, payload.data.scanId), eq(researchScans.reportJobId, job.id)),
          );
        if (research === undefined) return;
        const entry = await kb.createIn(
          tx,
          research.workspaceId,
          {
            kind: "note",
            title: `Page report: @${handle} on ${platform} (${date})`,
            bodyMd: reportBody(parsed.data.reportMd, parsed.data.insights),
            tags: ["research", `research:${platform}:${handle}`, COMPETITOR_REPORT_TAG],
          },
          reportActor(job),
        );
        await endResearchScan(tx, payload.data.scanId, job.id, {
          status: payload.data.failedVideos > 0 ? "partial" : "done",
          reportEntryId: entry.id,
        });
        return;
      }
      if (scan.reportJobId !== job.id || scan.status !== "reporting") {
        return;
      }
      const parsed = KbCompetitorReportResultSchema.safeParse(result);
      if (!parsed.success) {
        await finishScan(tx, scan.id, "failed", {
          error: scanError("invalid_result", "The report did not match the expected shape."),
        });
        return;
      }
      const { platform, handle } = payload.data.competitor;
      const date = (job.finishedAt ?? new Date()).toISOString().slice(0, 10);
      const actor = reportActor(job);
      const entry = await kb.createIn(
        tx,
        scan.workspaceId,
        {
          kind: "note",
          title: `Competitor report: @${handle} (${date})`,
          bodyMd: reportBody(parsed.data.reportMd, parsed.data.insights),
          tags: [
            "competitor",
            competitorTag(platform as CompetitorPlatform, handle),
            COMPETITOR_REPORT_TAG,
          ],
        },
        actor,
      );
      const status = payload.data.failedVideos > 0 ? "partial" : "done";
      await finishScan(tx, scan.id, status, { reportEntryId: entry.id });
      await audit(tx, {
        actorKind: actor.kind,
        actorId: actor.id,
        action: "competitor.scan.report",
        targetType: "competitor_scan",
        targetId: scan.id,
        data: { workspaceId: scan.workspaceId, entryId: entry.id, jobId: job.id, status },
      });
    },

    async onStatusChanged(job) {
      if (job.status !== "failed" && job.status !== "cancelled") {
        return;
      }
      const [research] = await db
        .select({ id: researchScans.id })
        .from(researchScans)
        .where(and(eq(researchScans.reportJobId, job.id), eq(researchScans.status, "reporting")));
      if (research !== undefined) {
        await transaction(db, (tx) =>
          endResearchScan(tx, research.id, job.id, {
            status: "failed",
            error:
              job.status === "cancelled"
                ? { code: "cancelled", message: "The report was cancelled.", retryable: true }
                : {
                    code: job.error?.code ?? "report_failed",
                    message: job.error?.message ?? "The report could not be written.",
                    retryable: true,
                  },
          }),
        );
        return;
      }
      await failReportingScan(
        db,
        job.id,
        job.status === "cancelled"
          ? scanError("cancelled", "The report was cancelled.")
          : scanError(
              job.error?.code ?? "report_failed",
              job.error?.message ?? "The report could not be written.",
            ),
      );
    },
  };
}
