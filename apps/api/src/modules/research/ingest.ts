import type { ResearchTaskRow } from "@loomcast/db";
import { jobs, researchAccounts, researchTasks, researchVideos } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { type Transaction, transaction } from "../../lib/db";
import { conflict, notFound } from "../../lib/errors";
import type { StudioActor } from "../studio/actor";
import { isId, type ResearchContext } from "./context";
import { parseIntel, storeIntel } from "./intel";
import { type ListingPurpose, parseListing, storeListing } from "./listing";
import type { PagesService } from "./pages";
import type { PostsService } from "./posts";

/** What a listing ingest did. */
export interface IngestListingResult {
  pageId: string;
  created: number;
  updated: number;
  snapshots: number;
  /** Extractions the page's policy queued from the listing. */
  queuedExtractions: number;
}

/**
 * Picks the extractions a fresh listing calls for and queues them; set by the refresh service.
 * Answers how many it queued.
 */
export type AfterListing = (
  tx: Transaction,
  task: ResearchTaskRow,
  posts: readonly { id: string; created: boolean }[],
) => Promise<number>;

export interface IngestService {
  listing(taskId: string, listing: unknown, actor: StudioActor): Promise<IngestListingResult>;
  intel(
    taskId: string,
    intel: unknown,
    actor: StudioActor,
  ): Promise<{ videoId: string; written: boolean }>;
  /**
   * The task `actor` may write for, locked in `tx`: a job token of the task's current job while
   * the task is active. 404 for no task; 409 `not_your_task` for any other token or a person;
   * 409 `task_ended` once the task ended; 409 `wrong_task` for a task of another kind.
   */
  ownTask(
    tx: Transaction,
    taskId: string,
    actor: StudioActor,
    kind?: "list" | "extract",
  ): Promise<ResearchTaskRow>;
  /** Set by the refresh service. */
  afterListing: AfterListing | null;
}

export function createIngestService(
  ctx: ResearchContext,
  pages: Pick<PagesService, "announce">,
  posts: Pick<PostsService, "announce">,
): IngestService {
  const { db, clock } = ctx;

  async function ownTask(
    tx: Transaction,
    taskId: string,
    actor: StudioActor,
    kind?: "list" | "extract",
  ) {
    const [task] = isId(taskId)
      ? await tx.select().from(researchTasks).where(eq(researchTasks.id, taskId)).for("update")
      : [];
    if (task === undefined) throw notFound("No research task has that id.");
    if (actor.kind !== "token" || actor.jobId == null || actor.jobId !== task.jobId) {
      throw conflict("Only the job token of the task's research job may send its results.", {
        reason: "not_your_task",
      });
    }
    if (task.status !== "queued" && task.status !== "running") {
      throw conflict("The task has ended.", { reason: "task_ended" });
    }
    if (kind !== undefined && task.kind !== kind) {
      throw conflict(`The task is not a ${kind === "list" ? "listing" : "extraction"}.`, {
        reason: "wrong_task",
      });
    }
    return task;
  }

  async function deviceOf(tx: Transaction, jobId: string | null): Promise<string | null> {
    if (jobId === null) return null;
    const [job] = await tx
      .select({ device: jobs.claimedByDevice })
      .from(jobs)
      .where(eq(jobs.id, jobId));
    return job?.device ?? null;
  }

  const service: IngestService = {
    afterListing: null,
    ownTask,

    async listing(taskId, value, actor) {
      const listing = parseListing(value);
      return transaction(db, async (tx) => {
        const task = await ownTask(tx, taskId, actor, "list");
        const [page] = await tx
          .select()
          .from(researchAccounts)
          .where(eq(researchAccounts.id, task.accountId));
        if (page === undefined) throw notFound("No research page has that id.");
        const stored = await storeListing(ctx, tx, page, listing, {
          source: "agent",
          deviceId: await deviceOf(tx, task.jobId),
          purpose: (task.purpose as ListingPurpose | null) ?? null,
          taskId: task.id,
        });
        const queuedExtractions = (await service.afterListing?.(tx, task, stored.posts)) ?? 0;
        await pages.announce(tx, [page.id]);
        // Every listed post: its numbers were read now, even when they did not change.
        await posts.announce(
          tx,
          stored.posts.map((post) => post.id),
        );
        await ctx.scheduleRecompute(tx, page.workspaceId);
        return {
          pageId: page.id,
          created: stored.created,
          updated: stored.updated,
          snapshots: stored.snapshots,
          queuedExtractions,
        };
      });
    },

    async intel(taskId, value, actor) {
      const intel = parseIntel(value);
      return transaction(db, async (tx) => {
        const task = await ownTask(tx, taskId, actor, "extract");
        const [post] =
          task.videoId === null
            ? []
            : await tx
                .select()
                .from(researchVideos)
                .where(eq(researchVideos.id, task.videoId))
                .for("update");
        if (post === undefined) throw notFound("No research post has that id.");
        const { written } = await storeIntel(tx, post, intel, {
          deviceId: await deviceOf(tx, task.jobId),
          now: clock.now(),
        });
        if (written) {
          await posts.announce(tx, [post.id]);
          ctx.publish(tx, {
            type: "research.intel.changed",
            payload: { workspaceId: post.workspaceId, videoId: post.id },
          });
        }
        return { videoId: post.id, written };
      });
    },
  };
  return service;
}
