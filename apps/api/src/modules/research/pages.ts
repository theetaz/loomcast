import {
  type CreateResearchPagesRequest,
  parseResearchProfile,
  RESEARCH_BUDGETS,
  RESEARCH_PACING,
  type ResearchExtractPolicy,
  type ResearchPage,
  type ResearchPageDetail,
  type ResearchPageHistory,
  type ResearchPageSchedule,
  type ResearchPagesQuery,
  type ResearchPlatform,
  type ResearchRefreshCadence,
  type ResearchRelevanceParts,
  researchRelevance,
  type UpdateResearchPageRequest,
} from "@loomcast/contracts";
import { type ResearchAccountRow, researchAccounts, researchVideos } from "@loomcast/db";
import { and, asc, count, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
import { actorUserId, type StudioActor } from "../studio/actor";
import { archivedWorkspace, isId, type ResearchContext } from "./context";
import { recordResearchEvent } from "./events";
import { NO_RELEVANCE_PARTS, toResearchPages } from "./mappers";
import { pageDetail } from "./profile";
import { pageSchedule } from "./schedule";
import { pageHistory } from "./snapshots";

const HOUR_MS = 60 * 60_000;

/** The base interval of each refresh cadence; `manual` is never refreshed on its own. */
const CADENCE_MS: Readonly<Record<ResearchRefreshCadence, number | null>> = {
  daily: 24 * HOUR_MS,
  weekly: 7 * 24 * HOUR_MS,
  manual: null,
};

/**
 * When a page is next listed: its cadence after `from`, varied by ±20% (`RESEARCH_PACING`) so
 * pages added together do not refresh together. Null for `manual`.
 */
export function plannedRefreshAt(
  cadence: ResearchRefreshCadence,
  from: Date,
  random: () => number,
): Date | null {
  const base = CADENCE_MS[cadence];
  if (base === null) return null;
  const factor = 1 + RESEARCH_PACING.refreshJitter * (2 * random() - 1);
  return new Date(from.getTime() + Math.round(base * factor));
}

/** Pages that count against `RESEARCH_BUDGETS.pagesPerWorkspace`: those being followed. */
export const COUNTED_PAGE_STATUSES = ["active", "paused"] as const;

export const pageNotFound = () => notFound("No research page has that id.");

/** What a new page is made from: a parsed profile and the options of the request. */
export interface NewPage {
  platform: ResearchPlatform;
  handle: string;
  profileUrl: string;
  refreshCadence?: ResearchRefreshCadence | undefined;
  extractPolicy?: ResearchExtractPolicy | undefined;
}

export interface AddPageInput {
  input: string;
  platform?: ResearchPlatform | undefined;
  refreshCadence?: ResearchRefreshCadence | undefined;
  extractPolicy?: ResearchExtractPolicy | undefined;
}

/**
 * Called in the transaction that made pages `active` (created or tracked), so their first listing
 * is queued. Set by the tasks service.
 */
export type OnPagesActivated = (
  tx: Transaction,
  pages: ResearchAccountRow[],
  actor: StudioActor,
) => Promise<void>;

/** Called before a page is deleted, outside any transaction, to cancel its tasks. */
export type OnPageRemoving = (page: ResearchAccountRow) => Promise<void>;

export interface PagesService {
  list(workspaceId: string, query?: ResearchPagesQuery): Promise<ResearchPage[] | null>;
  /**
   * Adds up to 20 pages, all or nothing. Nothing is fetched; each new page is active and its
   * first listing queued. A page the workspace has as a suggestion is tracked instead. 400 for a
   * line that does not parse; 409 `duplicate` (with `index` and `pageId`) for a page it already
   * follows; 409 `limit` past 100 followed pages. Null for no workspace.
   */
  create(
    workspaceId: string,
    input: CreateResearchPagesRequest,
    actor: StudioActor,
  ): Promise<ResearchPage[] | null>;
  /** One page for MCP: a page the workspace already has is answered (`created: false`). */
  add(
    workspaceId: string,
    input: AddPageInput,
    actor: StudioActor,
  ): Promise<{ page: ResearchPage; created: boolean } | null>;
  get(id: string, executor?: Executor): Promise<ResearchPage | null>;
  /** Account snapshots and posts per week since the first snapshot. */
  history(id: string): Promise<ResearchPageHistory | null>;
  /** When the page posts, in the workspace's time zone, with its cadence and breakout rate. */
  schedule(id: string): Promise<ResearchPageSchedule | null>;
  /** The page with its follower change, format and length bars and newest report. */
  detail(id: string): Promise<ResearchPageDetail | null>;
  row(id: string, executor?: Executor): Promise<ResearchAccountRow | null>;
  update(
    id: string,
    input: UpdateResearchPageRequest,
    actor: StudioActor,
  ): Promise<ResearchPage | null>;
  /** Cancels the page's tasks, then deletes it with its posts, intel and frames. */
  remove(id: string, actor: StudioActor): Promise<boolean>;
  workspaceOf(id: string): Promise<string | null>;
  /** Publishes `research.page.updated` for `ids` once `executor` commits. */
  announce(executor: Executor, ids: readonly string[]): Promise<void>;
}

export interface PagesHooks {
  onActivated?: OnPagesActivated;
  onRemoving?: OnPageRemoving;
}

const SORTS: Readonly<Record<NonNullable<ResearchPagesQuery["sort"]>, SQL[]>> = {
  relevance: [sql`${researchAccounts.relevance} desc nulls last`],
  followers: [sql`${researchAccounts.followers} desc nulls last`],
  median_views: [sql`${researchAccounts.medianViews} desc nulls last`],
  posts_per_week: [sql`${researchAccounts.postsPerWeek} desc nulls last`],
  last_listed: [sql`${researchAccounts.lastListedAt} desc nulls last`],
};

export function createPagesService(ctx: ResearchContext, hooks: PagesHooks = {}): PagesService {
  // The hooks object is read at call time, so the core may fill it in after building the services.
  const { db, clock } = ctx;

  async function load(executor: Executor, rows: readonly ResearchAccountRow[]) {
    return toResearchPages(executor, rows, ctx.live, ctx.sign);
  }

  async function row(id: string, executor: Executor = db) {
    if (!isId(id)) return null;
    const [found] = await executor
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, id));
    return found ?? null;
  }

  async function followed(tx: Transaction, workspaceId: string): Promise<number> {
    const [result] = await tx
      .select({ total: count() })
      .from(researchAccounts)
      .where(
        and(
          eq(researchAccounts.workspaceId, workspaceId),
          sql`${researchAccounts.status} in ('active', 'paused')`,
        ),
      );
    return result?.total ?? 0;
  }

  function limitReached() {
    return conflict(
      `A workspace follows at most ${RESEARCH_BUDGETS.pagesPerWorkspace} pages. Pause, archive or remove one first.`,
      { reason: "limit", limit: RESEARCH_BUDGETS.pagesPerWorkspace },
    );
  }

  /**
   * Inserts or tracks `pages` in one transaction. Duplicates of followed pages either throw
   * (`strict`) or are answered as they are.
   */
  async function addPages(
    tx: Transaction,
    workspaceId: string,
    pages: readonly NewPage[],
    strict: boolean,
    actor: StudioActor,
  ): Promise<{ rows: ResearchAccountRow[]; created: boolean[] }> {
    const now = clock.now();
    const rows: ResearchAccountRow[] = [];
    const created: boolean[] = [];
    const activated: ResearchAccountRow[] = [];
    let room = RESEARCH_BUDGETS.pagesPerWorkspace - (await followed(tx, workspaceId));
    for (const [index, page] of pages.entries()) {
      const [existing] = await tx
        .select()
        .from(researchAccounts)
        .where(
          and(
            eq(researchAccounts.workspaceId, workspaceId),
            eq(researchAccounts.platform, page.platform),
            eq(researchAccounts.handle, page.handle),
          ),
        )
        .for("update");
      if (existing !== undefined && existing.status !== "suggested") {
        if (strict) {
          throw conflict(`The workspace already has @${page.handle} on ${page.platform}.`, {
            reason: "duplicate",
            index,
            pageId: existing.id,
          });
        }
        rows.push(existing);
        created.push(false);
        continue;
      }
      if (room <= 0) throw limitReached();
      room -= 1;
      const cadence = page.refreshCadence ?? existing?.refreshCadence ?? "weekly";
      // Added by hand, unless it came from somewhere first (a studio suggestion, a competitor,
      // an idea): that source stays. Only discovered so far, it records the hand that followed it.
      const source =
        existing === undefined || existing.source === "discovered" ? "manual" : existing.source;
      const values = {
        status: "active" as const,
        source,
        addedBy: existing?.addedBy ?? actorUserId(actor),
        profileUrl: page.profileUrl,
        refreshCadence: cadence,
        extractPolicy: page.extractPolicy ?? existing?.extractPolicy ?? "breakouts",
        // Due now: the first listing is queued at once, and the sweep finds it if that fails.
        nextRefreshAt: cadence === "manual" ? null : now,
        updatedAt: now,
      };
      const [stored] =
        existing === undefined
          ? await tx
              .insert(researchAccounts)
              .values({ workspaceId, platform: page.platform, handle: page.handle, ...values })
              .returning()
          : await tx
              .update(researchAccounts)
              .set(values)
              .where(eq(researchAccounts.id, existing.id))
              .returning();
      if (stored === undefined) throw new Error("the research page was not stored");
      rows.push(stored);
      created.push(existing === undefined);
      activated.push(stored);
      await recordResearchEvent(ctx, tx, {
        workspaceId,
        kind: "page_added",
        pageId: stored.id,
        actorId: actorUserId(actor),
        data: { handle: stored.handle, platform: stored.platform, source: stored.source },
      });
    }
    if (activated.length > 0) await hooks.onActivated?.(tx, activated, actor);
    return { rows, created };
  }

  async function announce(executor: Executor, ids: readonly string[]) {
    if (ids.length === 0) return;
    const rows = await executor
      .select()
      .from(researchAccounts)
      .where(inArray(researchAccounts.id, [...new Set(ids)]));
    for (const page of await load(executor, rows)) {
      ctx.publish(executor, { type: "research.page.updated", payload: { page } });
    }
  }

  async function writableWorkspace(tx: Transaction, workspaceId: string) {
    const workspace = await ctx.workspace(tx, workspaceId);
    if (workspace === null) return null;
    if (workspace.archived) throw archivedWorkspace();
    return workspace;
  }

  return {
    row,
    announce,

    async list(workspaceId, query = {}) {
      if ((await ctx.workspace(db, workspaceId)) === null) return null;
      const filters: SQL[] = [eq(researchAccounts.workspaceId, workspaceId)];
      if (query.status !== undefined) filters.push(eq(researchAccounts.status, query.status));
      if (query.platform !== undefined) filters.push(eq(researchAccounts.platform, query.platform));
      if (query.q !== undefined) {
        const pattern = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const match = or(
          ilike(researchAccounts.handle, pattern),
          ilike(researchAccounts.displayName, pattern),
        );
        if (match !== undefined) filters.push(match);
      }
      const rows = await db
        .select()
        .from(researchAccounts)
        .where(and(...filters))
        .orderBy(...SORTS[query.sort ?? "relevance"], asc(researchAccounts.handle));
      return load(db, rows);
    },

    async create(workspaceId, input, actor) {
      const pages: NewPage[] = input.pages.map((line, index) => {
        const profile = parseResearchProfile(line.input, line.platform);
        if (profile === null) {
          throw validationFailed([
            { path: `pages.${index}.input`, message: "Not a profile link or handle" },
          ]);
        }
        return {
          ...profile,
          refreshCadence: input.refreshCadence,
          extractPolicy: input.extractPolicy,
        };
      });
      const seen = new Set<string>();
      for (const [index, page] of pages.entries()) {
        const key = `${page.platform}:${page.handle}`;
        if (seen.has(key)) {
          throw validationFailed([{ path: `pages.${index}.input`, message: "Listed twice" }]);
        }
        seen.add(key);
      }
      return transaction(db, async (tx) => {
        if ((await writableWorkspace(tx, workspaceId)) === null) return null;
        const { rows } = await addPages(tx, workspaceId, pages, true, actor);
        await announce(
          tx,
          rows.map((r) => r.id),
        );
        return load(tx, rows);
      });
    },

    async add(workspaceId, input, actor) {
      const profile = parseResearchProfile(input.input, input.platform);
      if (profile === null) {
        throw validationFailed([
          {
            path: "input",
            message:
              input.platform === undefined
                ? "Give a profile link, or a handle with its platform"
                : "Not a profile link or handle of that platform",
          },
        ]);
      }
      return transaction(db, async (tx) => {
        if ((await writableWorkspace(tx, workspaceId)) === null) return null;
        const { rows, created } = await addPages(
          tx,
          workspaceId,
          [
            {
              ...profile,
              refreshCadence: input.refreshCadence,
              extractPolicy: input.extractPolicy,
            },
          ],
          false,
          actor,
        );
        const [stored] = rows;
        if (stored === undefined) throw new Error("the research page was not stored");
        if (created[0] === true) await announce(tx, [stored.id]);
        const [page] = await load(tx, [stored]);
        if (page === undefined) throw new Error("the research page was not loaded");
        return { page, created: created[0] === true };
      });
    },

    async get(id, executor = db) {
      const found = await row(id, executor);
      if (found === null) return null;
      const [page] = await load(executor, [found]);
      return page ?? null;
    },

    async history(id) {
      const found = await row(id);
      if (found === null) return null;
      const workspace = await ctx.workspace(db, found.workspaceId);
      return pageHistory(db, found.id, workspace?.timeZone ?? "UTC", clock.now());
    },

    async schedule(id) {
      const found = await row(id);
      if (found === null) return null;
      const workspace = await ctx.workspace(db, found.workspaceId);
      return pageSchedule(db, found, workspace?.timeZone ?? "UTC", clock.now());
    },

    async detail(id) {
      const found = await row(id);
      if (found === null) return null;
      const [page] = await load(db, [found]);
      return page === undefined ? null : pageDetail(db, page, clock.now());
    },

    async update(id, input, actor) {
      return transaction(db, async (tx) => {
        const [current] = isId(id)
          ? await tx
              .select()
              .from(researchAccounts)
              .where(eq(researchAccounts.id, id))
              .for("update")
          : [];
        if (current === undefined) return null;
        await writableWorkspace(tx, current.workspaceId);
        const now = clock.now();
        const set: Partial<typeof researchAccounts.$inferInsert> = { updatedAt: now };
        let activated = false;
        if (input.status !== undefined && input.status !== current.status) {
          if (
            input.status === "active" &&
            !(COUNTED_PAGE_STATUSES as readonly string[]).includes(current.status) &&
            (await followed(tx, current.workspaceId)) >= RESEARCH_BUDGETS.pagesPerWorkspace
          ) {
            throw limitReached();
          }
          set.status = input.status;
          if (input.status === "active") {
            if (current.source === "discovered") set.source = "manual";
            if (current.addedBy === null) set.addedBy = actorUserId(actor);
            activated = current.status === "suggested" && current.lastListedAt === null;
          }
        }
        const cadence = input.refreshCadence ?? current.refreshCadence;
        if (input.refreshCadence !== undefined) set.refreshCadence = input.refreshCadence;
        if (input.extractPolicy !== undefined) set.extractPolicy = input.extractPolicy;
        const status = set.status ?? current.status;
        if (status !== "active" || cadence === "manual") {
          set.nextRefreshAt = null;
        } else if (
          input.refreshCadence !== undefined ||
          set.status !== undefined ||
          current.nextRefreshAt === null
        ) {
          set.nextRefreshAt =
            current.lastListedAt === null
              ? now
              : plannedRefreshAt(cadence, current.lastListedAt, ctx.random);
        }
        if (input.judged !== undefined) {
          const parts: ResearchRelevanceParts = {
            ...(current.relevanceParts ?? NO_RELEVANCE_PARTS),
            judged: input.judged,
            reason: input.judged === null ? null : "Set by hand.",
          };
          set.relevanceParts = parts;
          set.relevancePinned = input.judged !== null;
          set.relevance = researchRelevance(parts);
        }
        const [updated] = await tx
          .update(researchAccounts)
          .set(set)
          .where(eq(researchAccounts.id, id))
          .returning();
        if (updated === undefined) return null;
        if (activated) await hooks.onActivated?.(tx, [updated], actor);
        const event = {
          workspaceId: current.workspaceId,
          pageId: id,
          actorId: actorUserId(actor),
        };
        const words = { handle: current.handle, platform: current.platform };
        if (set.status === "paused") {
          await recordResearchEvent(ctx, tx, { ...event, kind: "page_paused", data: words });
        } else if (set.status === "active" && current.status === "paused") {
          await recordResearchEvent(ctx, tx, { ...event, kind: "page_resumed", data: words });
        } else if (set.status === "active") {
          await recordResearchEvent(ctx, tx, {
            ...event,
            kind: "page_added",
            data: { ...words, source: updated.source },
          });
        }
        if (input.refreshCadence !== undefined && input.refreshCadence !== current.refreshCadence) {
          await recordResearchEvent(ctx, tx, {
            ...event,
            kind: "page_cadence_changed",
            data: { ...words, from: current.refreshCadence, to: input.refreshCadence },
          });
        }
        await announce(tx, [id]);
        const [page] = await load(tx, [updated]);
        return page ?? null;
      });
    },

    async remove(id, actor) {
      const found = await row(id);
      if (found === null) return false;
      await hooks.onRemoving?.(found);
      return transaction(db, async (tx) => {
        const [current] = isId(id)
          ? await tx
              .select()
              .from(researchAccounts)
              .where(eq(researchAccounts.id, id))
              .for("update")
          : [];
        if (current === undefined) return false;
        const [posts] = await tx
          .select({ total: count() })
          .from(researchVideos)
          .where(eq(researchVideos.accountId, id));
        // Written before the delete: the event keeps the handle once the page is gone.
        await recordResearchEvent(ctx, tx, {
          workspaceId: current.workspaceId,
          kind: "page_removed",
          pageId: id,
          actorId: actorUserId(actor),
          data: { handle: current.handle, platform: current.platform, posts: posts?.total ?? 0 },
        });
        await tx.delete(researchAccounts).where(eq(researchAccounts.id, id));
        await ctx.scheduleRecompute(tx, current.workspaceId);
        return true;
      });
    },

    async workspaceOf(id) {
      return (await row(id))?.workspaceId ?? null;
    },
  };
}
