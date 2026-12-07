import {
  ACTIVE_STUDIO_RUN_STATUSES,
  type CursorPage,
  type ExtractResearchPostsResponse,
  type IntelDepth,
  isStudioSourceUrl,
  JOB_PRIORITIES,
  type JobError,
  type ResearchRunTarget,
  type ResearchTask,
  type ResearchTasksQuery,
  type StudioRunStatus,
  type StudioRunWarning,
  TERMINAL_STUDIO_RUN_STATUSES,
} from "@loomcast/contracts";
import {
  jobs,
  type ResearchAccountRow,
  type ResearchTaskRow,
  type ResearchVideoRow,
  researchAccounts,
  researchTasks,
  researchVideos,
} from "@loomcast/db";
import { and, desc, eq, inArray, lt, or, type SQL } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
import { actorUserId, type StudioActor } from "../studio/actor";
import { localDay, placeTask, researchLimits } from "./budget";
import { isId, type ResearchContext } from "./context";
import { hasEventSince, recordResearchEvent } from "./events";
import type { ListingPurpose } from "./listing";
import { toResearchTasks } from "./mappers";
import { listInstagramOfficially } from "./official";
import type { PagesService } from "./pages";
import { announcePosts } from "./posts";

/** Posts of most this many recent posts a listing asks `cm` for. */
export const LISTING_SCAN_POSTS = 60;

const ACTIVE: readonly StudioRunStatus[] = ACTIVE_STUDIO_RUN_STATUSES;
const isEnded = (status: StudioRunStatus) =>
  (TERMINAL_STUDIO_RUN_STATUSES as readonly StudioRunStatus[]).includes(status);

/** Kinds that are never extracted. */
const NOT_EXTRACTED: readonly string[] = ["image", "text"];

export const taskNotFound = () => notFound("No research task has that id.");

export interface QueueTaskInput {
  kind: "list" | "extract";
  page: ResearchAccountRow;
  /** The post of an `extract` task. */
  post?: ResearchVideoRow | null;
  scanId?: string | null;
  args: Record<string, unknown>;
  /** A person pressed the button: claimed before batch work. */
  interactive: boolean;
  /** The user it runs for; the workspace's creator when the server asks. */
  createdBy: string | null;
  /** The Chat conversation that asked for it, stored on its job and told when it ends. */
  conversationId?: string | null;
  /** Why a listing runs (`research_tasks.purpose`), for the activity feed and the refresh. */
  purpose?: ListingPurpose | null;
}

/** Changes to a task as its job moves; `null` fields are cleared. */
export interface TaskPatch {
  status?: StudioRunStatus;
  progress?: ResearchTaskRow["progress"];
  error?: JobError | null;
  warnings?: StudioRunWarning[];
  attempt?: number;
  jobId?: string | null;
  deviceId?: string | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
}

/** Called in the transaction that ended a task (scans advance from it). */
export type OnTaskEnded = (tx: Transaction, task: ResearchTaskRow) => Promise<void>;

/**
 * Called in the transaction that stored a server-side listing of a task, with the posts it
 * stored (the refresh service queues the page's policy extractions from it).
 */
export type OnTaskListed = (
  tx: Transaction,
  task: ResearchTaskRow,
  posts: readonly { id: string; created: boolean }[],
) => Promise<number>;

export interface TasksService {
  /**
   * Creates a task and queues its work: a `research.run` job paced and placed within the daily
   * caps, or, for an Instagram listing with the official API available, a server-side listing
   * once `tx` commits. Null when there is nothing to run (a Facebook listing, a post without a
   * public link).
   */
  queue(tx: Transaction, input: QueueTaskInput): Promise<ResearchTaskRow | null>;
  /** Queues the first listing of pages just made active, unless one is already on its way. */
  queueFirstListings(
    tx: Transaction,
    pages: readonly ResearchAccountRow[],
    createdBy: string | null,
  ): Promise<void>;
  /** `research.posts.extract`. */
  extract(
    input: { videoIds: readonly string[]; depth?: IntelDepth; force?: boolean },
    actor: StudioActor,
    options?: {
      interactive?: boolean;
      scanId?: string | null;
      tx?: Transaction;
      /**
       * The Chat conversation that asked; by default the conversation of the actor's chat job
       * (a Chat session's job token), so Chat hears when each extraction ends.
       */
      conversationId?: string | null;
    },
  ): Promise<ExtractResearchPostsResponse>;
  list(workspaceId: string, query: ResearchTasksQuery): Promise<CursorPage<ResearchTask> | null>;
  get(id: string, executor?: Executor): Promise<ResearchTask | null>;
  row(id: string, executor?: Executor): Promise<ResearchTaskRow | null>;
  /** Stops a task: a queued one at once, a running one when its agent stops. */
  cancel(id: string, actor: StudioActor): Promise<ResearchTask | null>;
  /** Cancels every active task of a page (before it is deleted). */
  cancelForPage(pageId: string): Promise<void>;
  /** Starts a task waiting for a later time now. 409 when it does not wait. */
  retryNow(id: string, actor: StudioActor): Promise<ResearchTask | null>;
  findByJob(jobId: string, executor?: Executor): Promise<ResearchTaskRow | null>;
  workspaceOf(id: string): Promise<string | null>;
  /** Applies `patch` to a task (already locked by the caller) and publishes it after commit. */
  update(tx: Transaction, task: ResearchTaskRow, patch: TaskPatch): Promise<ResearchTaskRow>;
  /** Publishes `research.task.updated` for `ids` once `executor` commits. */
  announce(executor: Executor, ids: readonly string[]): Promise<void>;
  /** Set by the scans service: a scan follows its tasks. */
  onEnded: OnTaskEnded | null;
  /** Set by the refresh service: extractions after a server-side listing. */
  onListed: OnTaskListed | null;
}

/** What a task runs on. Null when the post has no link a studio tool may fetch. */
export function taskTarget(
  kind: "list" | "extract",
  page: ResearchAccountRow,
  post: ResearchVideoRow | null | undefined,
): ResearchRunTarget | null {
  if (kind === "list") {
    return page.platform === "facebook"
      ? null
      : { kind: "profile", platform: page.platform, handle: page.handle };
  }
  const url = post?.url ?? null;
  return url !== null && isStudioSourceUrl(url) ? { kind: "url", url } : null;
}

export function taskLabel(
  kind: "list" | "extract",
  page: ResearchAccountRow,
  post?: ResearchVideoRow | null,
): string {
  return kind === "list" ? `List @${page.handle}` : `Extract ${post?.externalId ?? "a post"}`;
}

export function createTasksService(
  ctx: ResearchContext,
  pages: Pick<PagesService, "announce">,
): TasksService {
  const { db, clock } = ctx;

  async function row(id: string, executor: Executor = db) {
    if (!isId(id)) return null;
    const [found] = await executor.select().from(researchTasks).where(eq(researchTasks.id, id));
    return found ?? null;
  }

  async function mapped(executor: Executor, rows: readonly ResearchTaskRow[]) {
    return toResearchTasks(executor, rows, ctx.live);
  }

  async function announce(executor: Executor, ids: readonly string[]) {
    if (ids.length === 0) return;
    const rows = await executor
      .select()
      .from(researchTasks)
      .where(inArray(researchTasks.id, [...new Set(ids)]));
    for (const task of await mapped(executor, rows)) {
      ctx.publish(executor, { type: "research.task.updated", payload: { task } });
    }
  }

  async function update(tx: Transaction, task: ResearchTaskRow, patch: TaskPatch) {
    const [updated] = await tx
      .update(researchTasks)
      .set(patch)
      .where(eq(researchTasks.id, task.id))
      .returning();
    if (updated === undefined) throw new Error("the research task was not updated");
    await announce(tx, [task.id]);
    return updated;
  }

  /** Whether the official API may list this page instead of a Mac. */
  function official(page: ResearchAccountRow): boolean {
    return (
      page.platform === "instagram" &&
      (ctx.deps.instagramLookup !== undefined ||
        (ctx.deps.vault !== undefined && (ctx.deps.platforms?.meta ?? null) !== null))
    );
  }

  /** Queues the `research.run` job of a task that has none yet. */
  async function enqueueJob(
    tx: Transaction,
    task: ResearchTaskRow,
    page: ResearchAccountRow,
    post: ResearchVideoRow | null,
    interactive: boolean,
    conversationId: string | null = null,
  ): Promise<ResearchTaskRow | null> {
    const target = taskTarget(task.kind === "list" ? "list" : "extract", page, post);
    if (target === null) return null;
    const workspace = await ctx.workspace(tx, task.workspaceId);
    if (workspace === null) return null;
    const limits = await researchLimits(tx, task.workspaceId);
    const placement = await placeTask(tx, {
      workspaceId: task.workspaceId,
      timeZone: workspace.timeZone,
      kind: task.kind === "list" ? "list" : "extract",
      platform: page.platform,
      cap: task.kind === "list" ? limits.listingsPerDay : limits.extractionsPerDay,
      now: clock.now(),
      random: ctx.random,
      taskId: task.id,
    });
    const { jobId } = await ctx.executor.enqueue(tx, task, target, {
      priority: interactive ? JOB_PRIORITIES.interactive : JOB_PRIORITIES.batch,
      notBefore: placement.notBefore,
      createdBy: task.createdBy ?? workspace.createdBy,
      conversationId,
    });
    const [updated] = await tx
      .update(researchTasks)
      .set({ jobId })
      .where(eq(researchTasks.id, task.id))
      .returning();
    if (placement.deferred) {
      await budgetHit(
        tx,
        task.workspaceId,
        workspace.timeZone,
        task.kind === "list" ? "listings" : "extractions",
        task.kind === "list" ? limits.listingsPerDay : limits.extractionsPerDay,
      );
    }
    return updated ?? task;
  }

  /** Records that a daily cap was reached, once a local day per budget. */
  async function budgetHit(
    tx: Transaction,
    workspaceId: string,
    timeZone: string,
    budget: "listings" | "extractions",
    cap: number,
  ) {
    const day = localDay(clock.now(), timeZone);
    const seen = await hasEventSince(
      tx,
      workspaceId,
      "budget_hit",
      day.start,
      (data) => data.budget === budget,
    );
    if (seen) return;
    await recordResearchEvent(ctx, tx, {
      workspaceId,
      kind: "budget_hit",
      data: { budget, cap, resetsAt: day.end.toISOString() },
    });
  }

  /** The server-side Instagram listing of a `list` task, after the task was committed. */
  async function runOfficial(taskId: string, interactive: boolean) {
    const task = await row(taskId);
    if (task === null || task.status !== "queued" || task.jobId !== null) return;
    const [page] = await db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, task.accountId));
    if (page === undefined) return;
    await transaction(db, async (tx) => {
      await update(tx, task, { status: "running", startedAt: clock.now() });
    });
    const outcome = await listInstagramOfficially(ctx, page, undefined, {
      purpose: (task.purpose as ListingPurpose | null) ?? null,
      taskId: task.id,
    });
    await transaction(db, async (tx) => {
      const [current] = await tx
        .select()
        .from(researchTasks)
        .where(eq(researchTasks.id, taskId))
        .for("update");
      if (current === undefined || isEnded(current.status)) return;
      if (outcome.kind === "listed") {
        const ended = await update(tx, current, {
          status: "succeeded",
          progress: null,
          finishedAt: clock.now(),
        });
        await service.onListed?.(tx, ended, outcome.stored.posts);
        await pages.announce(tx, [page.id]);
        await ctx.scheduleRecompute(tx, page.workspaceId);
        await service.onEnded?.(tx, ended);
        return;
      }
      // The official API cannot list it: a studio Mac lists it logged out.
      const fallback = await update(tx, current, {
        status: "queued",
        startedAt: null,
        warnings: [
          ...current.warnings,
          { code: "official_unavailable", message: outcome.message.slice(0, 300) },
        ],
      });
      await enqueueJob(tx, fallback, page, null, interactive);
      await announce(tx, [taskId]);
    });
  }

  async function queue(tx: Transaction, input: QueueTaskInput): Promise<ResearchTaskRow | null> {
    const { kind, page } = input;
    const post = input.post ?? null;
    const serverSide = kind === "list" && official(page);
    if (!serverSide && taskTarget(kind, page, post) === null) return null;
    const [task] = await tx
      .insert(researchTasks)
      .values({
        workspaceId: page.workspaceId,
        scanId: input.scanId ?? null,
        kind,
        accountId: page.id,
        videoId: post?.id ?? null,
        label: taskLabel(kind, page, post),
        args: input.args,
        purpose: input.purpose ?? null,
        status: "queued",
        createdBy: input.createdBy,
        createdAt: clock.now(),
      })
      .returning();
    if (task === undefined) throw new Error("the research task was not stored");
    let queued: ResearchTaskRow | null = task;
    if (serverSide) {
      ctx.defer(tx, `official listing ${task.id}`, () => runOfficial(task.id, input.interactive));
    } else {
      queued = await enqueueJob(
        tx,
        task,
        page,
        post,
        input.interactive,
        input.conversationId ?? null,
      );
    }
    if (post !== null) {
      await tx
        .update(researchVideos)
        .set({ extractStatus: "queued", extractError: null })
        .where(eq(researchVideos.id, post.id));
      await announcePosts(ctx, tx, [post.id]);
    }
    await announce(tx, [task.id]);
    return queued;
  }

  async function activeTask(executor: Executor, filter: SQL): Promise<ResearchTaskRow | null> {
    const [found] = await executor
      .select()
      .from(researchTasks)
      .where(and(filter, inArray(researchTasks.status, [...ACTIVE])))
      .orderBy(desc(researchTasks.createdAt))
      .limit(1);
    return found ?? null;
  }

  async function endCancelled(task: ResearchTaskRow) {
    await transaction(db, async (tx) => {
      const [current] = await tx
        .select()
        .from(researchTasks)
        .where(eq(researchTasks.id, task.id))
        .for("update");
      if (current === undefined || isEnded(current.status)) return;
      const ended = await update(tx, current, {
        status: "cancelled",
        progress: null,
        error: { code: "cancelled", message: "The task was cancelled.", retryable: true },
        finishedAt: clock.now(),
      });
      if (current.videoId !== null) {
        await tx
          .update(researchVideos)
          .set({ extractStatus: "none" })
          .where(
            and(
              eq(researchVideos.id, current.videoId),
              inArray(researchVideos.extractStatus, ["queued", "running"]),
            ),
          );
        await announcePosts(ctx, tx, [current.videoId]);
      }
      await service.onEnded?.(tx, ended);
    });
  }

  /** Cancels one task: its job is asked to stop; a task whose job ended at once ends too. */
  async function cancelOne(task: ResearchTaskRow) {
    if (isEnded(task.status)) return;
    await ctx.executor.cancel(task);
    const job = task.jobId === null ? null : await ctx.deps.jobs.get(task.jobId);
    if (job === null || ["cancelled", "failed", "succeeded"].includes(job.status)) {
      await endCancelled(task);
    }
  }

  const service: TasksService = {
    onEnded: null,
    onListed: null,
    queue,
    row,
    update,
    announce,

    async queueFirstListings(tx, rows, createdBy) {
      for (const page of rows) {
        if (page.platform === "facebook") continue;
        const active = await activeTask(
          tx,
          and(eq(researchTasks.accountId, page.id), eq(researchTasks.kind, "list")) as SQL,
        );
        if (active !== null) continue;
        await queue(tx, {
          kind: "list",
          page,
          args: { scan: LISTING_SCAN_POSTS },
          interactive: true,
          createdBy,
          purpose: "first",
        });
      }
    },

    async extract(input, actor, options = {}) {
      const ids = [...input.videoIds];
      if (ids.some((id) => !isId(id))) throw notFound("No research post has that id.");
      const run = async (tx: Transaction): Promise<ExtractResearchPostsResponse> => {
        const conversationId =
          options.conversationId !== undefined
            ? options.conversationId
            : await conversationOfActor(tx, actor);
        const posts = await tx
          .select()
          .from(researchVideos)
          .where(inArray(researchVideos.id, ids))
          .for("update");
        if (posts.length !== new Set(ids).size) throw notFound("No research post has that id.");
        const workspaces = new Set(posts.map((post) => post.workspaceId));
        if (workspaces.size > 1) {
          throw validationFailed([
            { path: "videoIds", message: "The posts are in different workspaces" },
          ]);
        }
        const accountIds = [...new Set(posts.map((post) => post.accountId))];
        const accounts = await tx
          .select()
          .from(researchAccounts)
          .where(inArray(researchAccounts.id, accountIds));
        const pageBy = new Map(accounts.map((page) => [page.id, page]));
        const postBy = new Map(posts.map((post) => [post.id, post]));
        const results: ExtractResearchPostsResponse["results"] = [];
        const taskIds: string[] = [];
        for (const id of ids) {
          const post = postBy.get(id) as ResearchVideoRow;
          const page = pageBy.get(post.accountId) as ResearchAccountRow;
          if (post.extractStatus === "queued" || post.extractStatus === "running") {
            const active = await activeTask(
              tx,
              and(eq(researchTasks.videoId, id), eq(researchTasks.kind, "extract")) as SQL,
            );
            if (active !== null) {
              results.push({ videoId: id, outcome: "reused", task: null });
              taskIds.push(active.id);
              continue;
            }
          }
          if (post.extractStatus === "done" && input.force !== true) {
            results.push({ videoId: id, outcome: "already_done", task: null });
            continue;
          }
          const target = taskTarget("extract", page, post);
          if (
            NOT_EXTRACTED.includes(post.kind ?? "") ||
            post.extractStatus === "skipped" ||
            post.availability !== "ok" ||
            target === null
          ) {
            results.push({ videoId: id, outcome: "skipped", task: null });
            continue;
          }
          const task = await queue(tx, {
            kind: "extract",
            page,
            post,
            scanId: options.scanId ?? null,
            args: { depth: input.depth ?? "full" },
            interactive: options.interactive ?? true,
            createdBy: actorUserId(actor),
            conversationId,
          });
          results.push({ videoId: id, outcome: task === null ? "skipped" : "queued", task: null });
          if (task !== null) taskIds.push(task.id);
        }
        const taskRows =
          taskIds.length === 0
            ? []
            : await tx.select().from(researchTasks).where(inArray(researchTasks.id, taskIds));
        const queuedCount = results.filter((result) => result.outcome === "queued").length;
        const firstPost = posts[0];
        if (queuedCount > 0 && firstPost !== undefined) {
          await recordResearchEvent(ctx, tx, {
            workspaceId: firstPost.workspaceId,
            kind: "extraction_queued",
            actorId: actorUserId(actor),
            pageId: accountIds.length === 1 ? (accountIds[0] ?? null) : null,
            postId:
              queuedCount === 1
                ? (results.find((r) => r.outcome === "queued")?.videoId ?? null)
                : null,
            data: { posts: queuedCount, depth: input.depth ?? "full" },
          });
        }
        const tasks = await mapped(tx, taskRows);
        const taskByVideo = new Map(tasks.map((task) => [task.postId, task]));
        return {
          results: results.map((result) =>
            result.outcome === "queued" || result.outcome === "reused"
              ? { ...result, task: taskByVideo.get(result.videoId) ?? null }
              : result,
          ),
        };
      };
      return options.tx === undefined ? transaction(db, run) : run(options.tx);
    },

    async list(workspaceId, query) {
      if ((await ctx.workspace(db, workspaceId)) === null) return null;
      const limit = query.limit ?? 50;
      const filters: SQL[] = [eq(researchTasks.workspaceId, workspaceId)];
      if (query.status !== undefined) filters.push(eq(researchTasks.status, query.status));
      if (query.kind !== undefined) filters.push(eq(researchTasks.kind, query.kind));
      if (query.deviceId !== undefined) filters.push(eq(researchTasks.deviceId, query.deviceId));
      if (query.pageId !== undefined) filters.push(eq(researchTasks.accountId, query.pageId));
      if (query.scanId !== undefined) filters.push(eq(researchTasks.scanId, query.scanId));
      const cursor = decodeCursor(query.cursor);
      if (cursor !== null) {
        const after = or(
          lt(researchTasks.createdAt, cursor.at),
          and(eq(researchTasks.createdAt, cursor.at), lt(researchTasks.id, cursor.id)),
        );
        if (after !== undefined) filters.push(after);
      }
      const rows = await db
        .select()
        .from(researchTasks)
        .where(and(...filters))
        .orderBy(desc(researchTasks.createdAt), desc(researchTasks.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: await mapped(db, page),
        nextCursor:
          rows.length > limit && last !== undefined ? encodeCursor(last.createdAt, last.id) : null,
      };
    },

    async get(id, executor = db) {
      const found = await row(id, executor);
      if (found === null) return null;
      const [task] = await mapped(executor, [found]);
      return task ?? null;
    },

    async cancel(id, _actor) {
      const found = await row(id);
      if (found === null) return null;
      await cancelOne(found);
      return service.get(id);
    },

    async cancelForPage(pageId) {
      const active = await db
        .select()
        .from(researchTasks)
        .where(
          and(eq(researchTasks.accountId, pageId), inArray(researchTasks.status, [...ACTIVE])),
        );
      for (const task of active) await cancelOne(task);
    },

    async retryNow(id, _actor) {
      return transaction(db, async (tx) => {
        const found = await row(id, tx);
        if (found === null) return null;
        const [job] =
          found.status === "queued" && found.jobId !== null
            ? await tx.select().from(jobs).where(eq(jobs.id, found.jobId)).for("update")
            : [];
        const waiting =
          job !== undefined &&
          job.notBefore !== null &&
          job.notBefore.getTime() > clock.now().getTime();
        if (!waiting || (await ctx.deps.jobs.releaseNow(tx, job.id)) === null) {
          throw conflict("The task does not wait for a later start.", { reason: "not_waiting" });
        }
        await announce(tx, [id]);
        return service.get(id, tx);
      });
    },

    async findByJob(jobId, executor = db) {
      if (!isId(jobId)) return null;
      const [found] = await executor
        .select()
        .from(researchTasks)
        .where(eq(researchTasks.jobId, jobId));
      return found ?? null;
    },

    async workspaceOf(id) {
      return (await row(id))?.workspaceId ?? null;
    },
  };
  return service;
}

/** The conversation of the chat job a token was minted for, or null. */
export async function conversationOfActor(
  executor: Executor,
  actor: StudioActor,
): Promise<string | null> {
  if (actor.kind !== "token" || actor.jobId == null || !isId(actor.jobId)) return null;
  const [job] = await executor
    .select({ conversationId: jobs.conversationId })
    .from(jobs)
    .where(eq(jobs.id, actor.jobId));
  return job?.conversationId ?? null;
}

/** An opaque cursor of `(created_at, id)`. */
export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString("base64url");
}

export function decodeCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (cursor === undefined) return null;
  const [at, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const date = new Date(at ?? "");
  if (Number.isNaN(date.getTime()) || id === undefined || !isId(id)) {
    throw validationFailed([{ path: "cursor", message: "Not a cursor this list gave" }]);
  }
  return { at: date, id };
}
