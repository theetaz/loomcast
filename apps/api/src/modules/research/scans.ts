import {
  type CompetitorReportVideo,
  type CreateResearchScanRequest,
  CreateResearchScanRequestSchema,
  isStudioSourceUrl,
  type JobError,
  type KbCompetitorReportPayload,
  RESEARCH_SCAN_LIMITS,
  type ReferenceAnalysis,
  type ResearchScan,
  type ResearchScanCounts,
  type ResearchScanDetail,
  type ResearchScanStatus,
  researchExternalIdFromUrl,
} from "@loomcast/contracts";
import {
  type ResearchAccountRow,
  type ResearchScanRow,
  type ResearchTaskRow,
  type ResearchVideoRow,
  researchPostIntel,
  researchScans,
  researchTasks,
  researchVideos,
} from "@loomcast/db";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { type Executor, isUniqueViolation, type Transaction, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";
import { actorUserId, type StudioActor } from "../studio/actor";
import { archivedWorkspace, isId, type ResearchContext } from "./context";
import { iso } from "./mappers";
import type { PagesService } from "./pages";
import type { PostsService } from "./posts";
import { upsertVideos } from "./store";
import { LISTING_SCAN_POSTS, type TasksService } from "./tasks";

// A scan is "Scan now" on a page (list it, extract its top posts, write the report) or a refresh
// (list it, extract new posts as its policy says). Its status is derived from its tasks under a
// row lock, the way `competitors/progress.ts` follows a competitor scan:
//   listing → extracting n/m → reporting → done | partial | failed | cancelled.

const ACTIVE: readonly ResearchScanStatus[] = ["listing", "extracting", "reporting"];
const ENDED_TASK = ["succeeded", "failed", "cancelled"] as const;

/** The extra state a scan keeps in `requested`, besides what was asked for. */
interface ScanState {
  topN: number;
  depth: "quick" | "full";
  links?: string[];
  /** Posts picked for extraction, in rank order (set once the listing is in). */
  picked?: string[];
}

export const scanNotFound = () => notFound("No research scan has that id.");

export function toResearchScan(row: ResearchScanRow): ResearchScan {
  const state = row.requested as unknown as ScanState;
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    pageId: row.accountId,
    kind: row.kind === "refresh" ? "refresh" : "scan",
    status: row.status,
    requested: {
      topN: state.topN,
      depth: state.depth,
      ...(state.links === undefined ? {} : { links: state.links }),
    },
    counts: row.counts,
    reportEntryId: row.reportEntryId,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    finishedAt: iso(row.finishedAt),
  };
}

/**
 * Picks the posts a refresh extracts under its page's policy; set by the refresh service.
 * Answers the posts to extract and at which depth.
 */
export type RefreshPicks = (
  tx: Transaction,
  page: ResearchAccountRow,
  newPostIds: readonly string[],
) => Promise<{ posts: ResearchVideoRow[]; depth: "quick" | "full" }>;

export interface ScansService {
  /**
   * "Scan now": a list task, then the top `topN` posts by outlier extracted, then the report;
   * or exactly `links` extracted (no listing). 409 `scan_in_progress` while the page has an active
   * scan; Facebook pages need links (400).
   */
  create(
    pageId: string,
    input: CreateResearchScanRequest,
    actor: StudioActor,
  ): Promise<ResearchScan | null>;
  /** "Refresh now", and the scheduled refresh: a list task, then extractions by the page's policy. */
  refresh(
    pageId: string,
    actor: StudioActor,
    options?: { interactive?: boolean; tx?: Transaction },
  ): Promise<ResearchScan | null>;
  get(id: string): Promise<ResearchScanDetail | null>;
  cancel(id: string, actor: StudioActor): Promise<ResearchScan | null>;
  workspaceOf(id: string): Promise<string | null>;
  /** Re-derives a scan from its tasks (locked); called whenever one of its tasks ends. */
  advance(tx: Transaction, scanId: string): Promise<void>;
  /** Set by the refresh service. */
  refreshPicks: RefreshPicks | null;
}

/** What `ReferenceAnalysis` a report (or a knowledge reference) reads from a post's stored intel. */
export function analysisOf(intel: typeof researchPostIntel.$inferSelect): ReferenceAnalysis {
  const hook = intel.hook as { words?: string; type?: string | null; endS?: number } | null;
  const beats = (
    intel.beats as { label: string; startS: number; endS: number; summary: string }[]
  ).slice(0, 30);
  const pacing = intel.pacing as {
    cutsPerMinute?: number | null;
    wordsPerMinute?: number | null;
  } | null;
  const cta = intel.cta as { text?: string } | null;
  const takeaways = intel.takeaways.filter((t) => t.trim() !== "").slice(0, 10);
  return {
    hook: {
      text: (hook?.words ?? "").trim().slice(0, 500) || "No hook recorded.",
      type: (hook?.type ?? "").trim().slice(0, 64) || "unknown",
      ...(hook?.endS === undefined
        ? {}
        : { timeToHookMs: Math.round(Math.min(hook.endS, 3_600) * 1_000) }),
    },
    structure: beats
      .filter((beat) => beat.label.trim() !== "" && beat.summary.trim() !== "")
      .map((beat) => ({
        label: beat.label.trim().slice(0, 80),
        startMs: Math.round(Math.min(beat.startS, 3_600) * 1_000),
        endMs: Math.round(Math.min(Math.max(beat.endS, beat.startS), 3_600) * 1_000),
        summary: beat.summary.trim().slice(0, 1_000),
      })),
    pacing: {
      ...(pacing?.wordsPerMinute == null
        ? {}
        : { wordsPerMinute: Math.min(pacing.wordsPerMinute, 1_000) }),
      ...(pacing?.cutsPerMinute == null
        ? {}
        : { cutsPerMinute: Math.min(pacing.cutsPerMinute, 600) }),
      notes: "",
    },
    retention: [],
    ...(cta?.text === undefined || cta.text.trim() === ""
      ? {}
      : { cta: cta.text.trim().slice(0, 500) }),
    takeaways:
      takeaways.length > 0 ? takeaways : [(intel.summary ?? "No takeaway recorded.").slice(0, 500)],
    applicability: (intel.summary ?? "").trim().slice(0, 2_000) || "Not assessed.",
  };
}

export function createScansService(
  ctx: ResearchContext,
  pages: Pick<PagesService, "announce" | "row">,
  posts: Pick<PostsService, "announce">,
  tasks: TasksService,
): ScansService {
  const { db, clock } = ctx;

  async function row(id: string, executor: Executor = db) {
    if (!isId(id)) return null;
    const [found] = await executor.select().from(researchScans).where(eq(researchScans.id, id));
    return found ?? null;
  }

  async function announce(executor: Executor, scan: ResearchScanRow) {
    ctx.publish(executor, {
      type: "research.scan.updated",
      payload: { scan: toResearchScan(scan) },
    });
    await pages.announce(executor, [scan.accountId]);
  }

  async function patch(
    tx: Transaction,
    scan: ResearchScanRow,
    set: Partial<typeof researchScans.$inferInsert>,
  ): Promise<ResearchScanRow> {
    const [updated] = await tx
      .update(researchScans)
      .set(set)
      .where(eq(researchScans.id, scan.id))
      .returning();
    if (updated === undefined) throw new Error("the research scan was not updated");
    await announce(tx, updated);
    return updated;
  }

  async function startScan(
    tx: Transaction,
    page: ResearchAccountRow,
    kind: "scan" | "refresh",
    state: ScanState,
    actor: StudioActor,
  ): Promise<ResearchScanRow> {
    const active = await tx
      .select({ id: researchScans.id })
      .from(researchScans)
      .where(and(eq(researchScans.accountId, page.id), inArray(researchScans.status, [...ACTIVE])))
      .limit(1);
    if (active.length > 0) {
      throw conflict("The page is being scanned. Wait for it or cancel it.", {
        reason: "scan_in_progress",
        scanId: active[0]?.id,
      });
    }
    try {
      const [scan] = await tx
        .insert(researchScans)
        .values({
          workspaceId: page.workspaceId,
          accountId: page.id,
          kind,
          status: "listing",
          requested: state as unknown as Record<string, unknown>,
          createdBy: actorUserId(actor),
          createdAt: clock.now(),
        })
        .returning();
      if (scan === undefined) throw new Error("the research scan was not stored");
      return scan;
    } catch (error) {
      if (isUniqueViolation(error, "research_scans_one_active_uq")) {
        throw conflict("The page is being scanned. Wait for it or cancel it.", {
          reason: "scan_in_progress",
        });
      }
      throw error;
    }
  }

  /** Posts of the page made from pasted links: each must be a post link of the page's platform. */
  async function linkedPosts(tx: Transaction, page: ResearchAccountRow, links: readonly string[]) {
    const writes = links.map((url, index) => {
      const externalId = researchExternalIdFromUrl(page.platform, url);
      if (externalId === null || !isStudioSourceUrl(url)) {
        throw validationFailed([
          { path: `links.${index}`, message: `Not a link to one ${page.platform} post` },
        ]);
      }
      return { externalId, source: "manual" as const, url };
    });
    const stored = await upsertVideos(tx, page, writes);
    const ids = stored.map((post) => post.id);
    return tx.select().from(researchVideos).where(inArray(researchVideos.id, ids));
  }

  /** Queues extractions of `picks` under the scan; posts already done count as extracted. */
  async function extractPicks(
    tx: Transaction,
    scan: ResearchScanRow,
    page: ResearchAccountRow,
    picks: readonly ResearchVideoRow[],
    depth: "quick" | "full",
    interactive: boolean,
  ) {
    for (const post of picks) {
      if (
        post.extractStatus === "done" ||
        post.extractStatus === "queued" ||
        post.extractStatus === "running"
      )
        continue;
      await tasks.queue(tx, {
        kind: "extract",
        page,
        post,
        scanId: scan.id,
        args: { depth },
        interactive,
        createdBy: scan.createdBy,
      });
    }
    const state = scan.requested as unknown as ScanState;
    return patch(tx, scan, {
      status: "extracting",
      requested: { ...state, picked: picks.map((post) => post.id) } as unknown as Record<
        string,
        unknown
      >,
      counts: { ...scan.counts, picked: picks.length },
    });
  }

  /** The report job of a scan whose extractions are in. */
  async function queueReport(
    tx: Transaction,
    scan: ResearchScanRow,
    page: ResearchAccountRow,
    picked: readonly string[],
    failed: number,
  ) {
    const rows = await tx
      .select({ post: researchVideos, intel: researchPostIntel })
      .from(researchVideos)
      .innerJoin(researchPostIntel, eq(researchPostIntel.videoId, researchVideos.id))
      .where(inArray(researchVideos.id, [...picked]));
    const byId = new Map(rows.map((r) => [r.post.id, r]));
    const videos: CompetitorReportVideo[] = [];
    for (const id of picked) {
      const found = byId.get(id);
      if (found === undefined || found.post.url === null) continue;
      videos.push({
        rank: videos.length + 1,
        entryId: null,
        videoId: found.post.id,
        url: found.post.url,
        caption: found.post.caption?.slice(0, 2_200) ?? null,
        metrics: {
          views: found.post.views,
          likes: found.post.likes,
          comments: found.post.comments,
          postedAt: iso(found.post.postedAt),
        },
        durationMs:
          found.intel.durationS === null ? null : Math.round(found.intel.durationS * 1_000),
        analysis: analysisOf(found.intel),
        summaryMd: (found.intel.summary ?? "").slice(0, 4_000),
      });
      if (videos.length >= RESEARCH_SCAN_LIMITS.topNMax) break;
    }
    if (videos.length === 0) {
      return patch(tx, scan, {
        status: "failed",
        error: {
          code: "no_extractions",
          message: "No post of the scan could be extracted.",
          retryable: true,
        },
        finishedAt: clock.now(),
      });
    }
    const payload: KbCompetitorReportPayload = {
      workspaceId: scan.workspaceId,
      scanId: scan.id,
      competitor: {
        platform: page.platform,
        handle: page.handle,
        displayName: page.displayName,
        followersCount: page.followers,
        mediaCount: page.postsCount,
      },
      videos,
      failedVideos: Math.min(failed, 20),
    };
    const workspace = await ctx.workspace(tx, scan.workspaceId);
    const { job } = await ctx.deps.jobs.enqueue(tx, {
      type: "kb.competitor_report",
      payload,
      workspaceId: scan.workspaceId,
      idempotencyKey: `research.scan:${scan.id}:report`,
      createdBy: scan.createdBy ?? workspace?.createdBy ?? "",
    });
    return patch(tx, scan, { status: "reporting", reportJobId: job.id });
  }

  async function advance(tx: Transaction, scanId: string) {
    const [scan] = await tx
      .select()
      .from(researchScans)
      .where(eq(researchScans.id, scanId))
      .for("update");
    if (scan === undefined || !ACTIVE.includes(scan.status) || scan.status === "reporting") return;
    const page = await pages.row(scan.accountId, tx);
    if (page === null) return;
    const state = scan.requested as unknown as ScanState;
    const scanTasks = await tx
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.scanId, scan.id));
    const listTask = scanTasks.find((task) => task.kind === "list");
    const extracts = scanTasks.filter((task) => task.kind === "extract");
    const isEnded = (task: ResearchTaskRow) =>
      (ENDED_TASK as readonly string[]).includes(task.status);

    if (scan.status === "listing") {
      if (listTask !== undefined && !isEnded(listTask)) return;
      if (listTask !== undefined && listTask.status !== "succeeded") {
        await patch(tx, scan, {
          status: listTask.status === "cancelled" ? "cancelled" : "failed",
          error: listTask.error,
          finishedAt: clock.now(),
        });
        return;
      }
      const [listed] = await tx
        .select({ total: sql<number>`count(*)`.mapWith(Number) })
        .from(researchVideos)
        .where(eq(researchVideos.accountId, page.id));
      const counts: ResearchScanCounts = { ...scan.counts, listed: listed?.total ?? 0 };
      const listedScan = await patch(tx, scan, { counts });
      if (scan.kind === "refresh") {
        const fresh = await tx
          .select({ id: researchVideos.id })
          .from(researchVideos)
          .where(
            and(
              eq(researchVideos.accountId, page.id),
              sql`${researchVideos.createdAt} >= ${scan.createdAt}`,
            ),
          );
        const picks = (await service.refreshPicks?.(
          tx,
          page,
          fresh.map((p) => p.id),
        )) ?? { posts: [], depth: "quick" as const };
        await extractPicks(tx, listedScan, page, picks.posts, picks.depth, false);
      } else {
        const top = await tx
          .select()
          .from(researchVideos)
          .where(
            and(
              eq(researchVideos.accountId, page.id),
              eq(researchVideos.availability, "ok"),
              notInArray(researchVideos.extractStatus, ["skipped"]),
              sql`coalesce(${researchVideos.kind}, 'video') not in ('image', 'text')`,
            ),
          )
          .orderBy(
            sql`${researchVideos.outlierScore} desc nulls last`,
            desc(researchVideos.views),
            asc(researchVideos.id),
          )
          .limit(state.topN);
        await extractPicks(tx, listedScan, page, top, state.depth, true);
      }
      return advance(tx, scanId);
    }

    // Extracting: wait for every extraction, then count and report.
    if (extracts.some((task) => !isEnded(task))) {
      const extracted = extracts.filter((task) => task.status === "succeeded").length;
      const failed = extracts.filter((task) => task.status === "failed").length;
      if (extracted !== scan.counts.extracted || failed !== scan.counts.failed) {
        await patch(tx, scan, { counts: { ...scan.counts, extracted, failed } });
      }
      return;
    }
    const picked = state.picked ?? [];
    const done =
      picked.length === 0
        ? []
        : await tx
            .select({ id: researchVideos.id })
            .from(researchVideos)
            .where(
              and(inArray(researchVideos.id, picked), eq(researchVideos.extractStatus, "done")),
            );
    const failed = extracts.filter((task) => task.status === "failed").length;
    const counts = { ...scan.counts, extracted: done.length, failed };
    const counted = await patch(tx, scan, { counts });
    if (scan.kind === "refresh") {
      await patch(tx, counted, {
        status: failed > 0 ? "partial" : "done",
        finishedAt: clock.now(),
      });
      return;
    }
    await queueReport(
      tx,
      counted,
      page,
      picked.filter((id) => done.some((d) => d.id === id)),
      failed,
    );
  }

  const service: ScansService = {
    refreshPicks: null,
    advance,

    async create(pageId, raw, actor) {
      const parsed = CreateResearchScanRequestSchema.safeParse(raw);
      if (!parsed.success) throw validationFailed(issueDetails(parsed.error));
      const input = parsed.data;
      return transaction(db, async (tx) => {
        const page = await pages.row(pageId, tx);
        if (page === null) return null;
        const workspace = await ctx.workspace(tx, page.workspaceId);
        if (workspace?.archived === true) throw archivedWorkspace();
        if (page.platform === "facebook" && input.links === undefined) {
          throw validationFailed([{ path: "links", message: "Facebook pages take pasted links" }]);
        }
        const state: ScanState = {
          topN: input.links?.length ?? input.topN,
          depth: input.depth,
          ...(input.links === undefined ? {} : { links: input.links }),
        };
        const scan = await startScan(tx, page, "scan", state, actor);
        if (input.links !== undefined) {
          const linked = await linkedPosts(tx, page, input.links);
          await posts.announce(
            tx,
            linked.map((post) => post.id),
          );
          const byUrl = new Map(linked.map((post) => [post.url, post]));
          const picks = input.links.flatMap((url) => {
            const post = byUrl.get(url);
            return post === undefined ? [] : [post];
          });
          const extracting = await extractPicks(tx, scan, page, picks, input.depth, true);
          await advance(tx, extracting.id);
        } else {
          const task = await tasks.queue(tx, {
            kind: "list",
            page,
            scanId: scan.id,
            args: { scan: LISTING_SCAN_POSTS },
            interactive: true,
            createdBy: actorUserId(actor),
            purpose: "scan",
          });
          if (task === null)
            throw validationFailed([{ path: "links", message: "This page takes pasted links" }]);
          await announce(tx, scan);
        }
        return toResearchScan((await row(scan.id, tx)) ?? scan);
      });
    },

    async refresh(pageId, actor, options = {}) {
      const run = async (tx: Transaction) => {
        const page = await pages.row(pageId, tx);
        if (page === null) return null;
        if (page.platform === "facebook") {
          throw validationFailed([
            { path: "pageId", message: "Facebook pages take pasted links: scan them with links" },
          ]);
        }
        const scan = await startScan(tx, page, "refresh", { topN: 0, depth: "quick" }, actor);
        await tasks.queue(tx, {
          kind: "list",
          page,
          scanId: scan.id,
          args: { scan: LISTING_SCAN_POSTS },
          interactive: options.interactive ?? true,
          createdBy: actorUserId(actor),
          purpose: (options.interactive ?? true) ? "manual" : "refresh",
        });
        await announce(tx, scan);
        return toResearchScan(scan);
      };
      return options.tx === undefined ? transaction(db, run) : run(options.tx);
    },

    async get(id) {
      const scan = await row(id);
      if (scan === null) return null;
      const taskRows = await db
        .select()
        .from(researchTasks)
        .where(eq(researchTasks.scanId, id))
        .orderBy(asc(researchTasks.createdAt), asc(researchTasks.id));
      const mapped = await Promise.all(taskRows.map((task) => tasks.get(task.id)));
      return {
        scan: toResearchScan(scan),
        tasks: mapped.flatMap((task) => (task === null ? [] : [task])),
      };
    },

    async cancel(id, actor) {
      const scan = await row(id);
      if (scan === null) return null;
      if (!ACTIVE.includes(scan.status)) return toResearchScan(scan);
      // The scan ends first, so its tasks ending one by one do not move it again.
      const cancelled = await transaction(db, async (tx) => {
        const [locked] = await tx
          .select()
          .from(researchScans)
          .where(eq(researchScans.id, id))
          .for("update");
        if (locked === undefined || !ACTIVE.includes(locked.status)) return locked ?? scan;
        return patch(tx, locked, {
          status: "cancelled",
          error: {
            code: "cancelled",
            message: "The scan was cancelled.",
            retryable: true,
          } satisfies JobError,
          finishedAt: clock.now(),
        });
      });
      const active = await db
        .select({ id: researchTasks.id })
        .from(researchTasks)
        .where(
          and(eq(researchTasks.scanId, id), inArray(researchTasks.status, ["queued", "running"])),
        );
      for (const task of active) await tasks.cancel(task.id, actor);
      if (scan.reportJobId !== null) await ctx.executor.cancelJob(scan.reportJobId);
      return toResearchScan(cancelled);
    },

    async workspaceOf(id) {
      return (await row(id))?.workspaceId ?? null;
    },
  };
  return service;
}
