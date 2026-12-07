import {
  type CursorPage,
  RESEARCH_LENGTH_RANGES,
  type ResearchPost,
  type ResearchPostDetail,
  type ResearchPostsPage,
  type ResearchPostsPageQuery,
  type ResearchPostsQuery,
} from "@loomcast/contracts";
import {
  type ResearchVideoRow,
  researchAccounts,
  researchPostIntel,
  researchTasks,
  researchVideoSnapshots,
  researchVideos,
} from "@loomcast/db";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { validationFailed } from "../../lib/errors";
import { paginate } from "../../lib/pagination";
import { isId, type ResearchContext } from "./context";
import { loadIntel } from "./intel";
import { iso, postedOrSeen, toPageRef, toResearchPages, toResearchTasks } from "./mappers";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/** A one-hour URL of a stored frame, or null when it cannot be signed (no storage, not ready). */
export function frameUrl(ctx: ResearchContext, assetId: string | null): Promise<string | null> {
  return ctx.sign(assetId);
}

function toResearchPost(
  row: ResearchVideoRow,
  handle: string,
  coverUrl: string | null,
  thumbnailUrl: string | null,
  hasIntel: boolean,
): ResearchPost {
  return {
    id: row.id,
    accountId: row.accountId,
    handle,
    platform: row.platform,
    externalId: row.externalId,
    url: row.url,
    caption: row.caption,
    postedAt: iso(row.postedAt),
    durationS: row.durationS,
    views: row.views,
    likes: row.likes,
    comments: row.comments,
    shares: row.shares,
    outlierScore: row.outlierScore,
    topic: row.topic,
    tags: row.tags,
    hook: row.hook,
    format: row.format,
    notes: row.notes,
    source: row.source,
    firstSeenAt: row.firstSeenAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    kind: row.kind,
    width: row.width,
    height: row.height,
    saves: row.saves,
    isRepost: row.isRepost,
    postedAtApprox: row.postedAtApprox,
    availability: row.availability,
    checkedAt: iso(row.checkedAt),
    extractStatus: row.extractStatus,
    extractError: row.extractError,
    coverUrl,
    // The stored thumbnail, else the extraction's cover: both are our own copies.
    thumbnailUrl: thumbnailUrl ?? coverUrl,
    thumbnailStatus: row.thumbnailStatus,
    metricsAt: iso(row.metricsAt),
    hasIntel,
  };
}

/** Posts with their page's handle, cover URL and whether they have intel, in the order given. */
export async function toResearchPosts(
  ctx: ResearchContext,
  executor: Executor,
  rows: readonly ResearchVideoRow[],
): Promise<ResearchPost[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [accounts, intel] = await Promise.all([
    executor
      .select({ id: researchAccounts.id, handle: researchAccounts.handle })
      .from(researchAccounts)
      .where(inArray(researchAccounts.id, [...new Set(rows.map((row) => row.accountId))])),
    executor
      .select({ videoId: researchPostIntel.videoId, coverAssetId: researchPostIntel.coverAssetId })
      .from(researchPostIntel)
      .where(inArray(researchPostIntel.videoId, ids)),
  ]);
  const handleBy = new Map(accounts.map((row) => [row.id, row.handle]));
  const intelBy = new Map(intel.map((row) => [row.videoId, row.coverAssetId]));
  return Promise.all(
    rows.map(async (row) => {
      const [cover, thumbnail] = await Promise.all([
        frameUrl(ctx, intelBy.get(row.id) ?? null),
        ctx.sign(row.thumbnailAssetId),
      ]);
      return toResearchPost(
        row,
        handleBy.get(row.accountId) ?? "",
        cover,
        thumbnail,
        intelBy.has(row.id),
      );
    }),
  );
}

/** Publishes `research.post.updated` for `ids` once `executor` commits. */
export async function announcePosts(
  ctx: ResearchContext,
  executor: Executor,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  const rows = await executor
    .select()
    .from(researchVideos)
    .where(inArray(researchVideos.id, [...new Set(ids)]));
  for (const post of await toResearchPosts(ctx, executor, rows)) {
    ctx.publish(executor, { type: "research.post.updated", payload: { post } });
  }
}

/** The sort key of a post list and the cursor's value of a row. */
const SORT_KEYS = {
  outlier: sql`coalesce(${researchVideos.outlierScore}, -1)`,
  views: sql`coalesce(${researchVideos.views}, -1)`,
  recent: sql`floor(extract(epoch from ${postedOrSeen}) * 1000)`,
} as const;

function encode(value: number, id: string): string {
  return Buffer.from(JSON.stringify([value, id])).toString("base64url");
}

function decode(cursor: string): { value: number; id: string } {
  try {
    const [value, id] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown[];
    if (typeof value === "number" && typeof id === "string" && isId(id)) return { value, id };
  } catch {
    // Falls through to the refusal.
  }
  throw validationFailed([{ path: "cursor", message: "Not a cursor this list gave" }]);
}

type PostFilters = Omit<ResearchPostsQuery, "cursor" | "limit">;

/** The conditions of a post list (over `research_videos` left-joined to its intel). */
function postFilters(workspaceId: string, query: PostFilters): (SQL | undefined)[] {
  const filters: (SQL | undefined)[] = [eq(researchVideos.workspaceId, workspaceId)];
  if (query.pageId !== undefined) filters.push(eq(researchVideos.accountId, query.pageId));
  if (query.platform !== undefined) filters.push(eq(researchVideos.platform, query.platform));
  if (query.kind !== undefined) filters.push(eq(researchVideos.kind, query.kind));
  if (query.length !== undefined) {
    filters.push(
      or(
        ...query.length.map((bucket) => {
          const [from, to] = RESEARCH_LENGTH_RANGES[bucket];
          return and(
            gte(researchVideos.durationS, from),
            to === null ? undefined : lt(researchVideos.durationS, to),
          );
        }),
      ),
    );
  }
  if (query.minOutlier !== undefined)
    filters.push(gte(researchVideos.outlierScore, query.minOutlier));
  if (query.since !== undefined) filters.push(gte(postedOrSeen, new Date(query.since)));
  if (query.topic !== undefined) filters.push(eq(researchVideos.topic, query.topic.toLowerCase()));
  if (query.extracted === true) filters.push(isNotNull(researchPostIntel.videoId));
  if (query.extracted === false) filters.push(isNull(researchPostIntel.videoId));
  if (query.q !== undefined) {
    const tsquery = sql`websearch_to_tsquery('english', ${query.q})`;
    filters.push(
      or(
        sql`${researchVideos.search} @@ ${tsquery}`,
        sql`${researchPostIntel.search} @@ ${tsquery}`,
      ),
    );
  }
  return filters;
}

export interface PostsService {
  /**
   * The "what we know" page of a post: its numbers over time, intel, shots, frames, the signed
   * sprite and its newest extraction task.
   */
  get(id: string): Promise<ResearchPostDetail | null>;
  /** `research.posts.list`: filters, full-text search and sorts, newest-first ties by id. */
  list(workspaceId: string, query: ResearchPostsQuery): Promise<CursorPage<ResearchPost> | null>;
  /**
   * `research.posts.page`: the same filters and sorts in numbered pages, with the total and when
   * the matching posts' numbers were last read.
   */
  page(workspaceId: string, query: ResearchPostsPageQuery): Promise<ResearchPostsPage | null>;
  workspaceOf(id: string): Promise<string | null>;
  row(id: string, executor?: Executor): Promise<ResearchVideoRow | null>;
  /** Publishes `research.post.updated` for `ids` once `executor` commits. */
  announce(executor: Executor, ids: readonly string[]): Promise<void>;
}

export function createPostsService(ctx: ResearchContext): PostsService {
  const { db } = ctx;

  async function row(id: string, executor: Executor = db) {
    if (!isId(id)) return null;
    const [found] = await executor.select().from(researchVideos).where(eq(researchVideos.id, id));
    return found ?? null;
  }

  return {
    row,
    announce: (executor, ids) => announcePosts(ctx, executor, ids),

    async workspaceOf(id) {
      return (await row(id))?.workspaceId ?? null;
    },

    async get(id) {
      const post = await row(id);
      if (post === null) return null;
      const [account] = await db
        .select()
        .from(researchAccounts)
        .where(eq(researchAccounts.id, post.accountId));
      if (account === undefined) return null;
      const [[page], [mapped], stored, snapshots, [task]] = await Promise.all([
        toResearchPages(db, [account], ctx.live, ctx.sign),
        toResearchPosts(ctx, db, [post]),
        loadIntel(db, post, account.handle),
        db
          .select()
          .from(researchVideoSnapshots)
          .where(eq(researchVideoSnapshots.videoId, post.id))
          .orderBy(asc(researchVideoSnapshots.capturedAt)),
        db
          .select()
          .from(researchTasks)
          .where(and(eq(researchTasks.videoId, post.id), eq(researchTasks.kind, "extract")))
          .orderBy(desc(researchTasks.createdAt))
          .limit(1),
      ]);
      if (page === undefined || mapped === undefined) return null;
      const layout = stored.row?.spriteLayout ?? null;
      const spriteUrl = await frameUrl(ctx, stored.row?.spriteAssetId ?? null);
      return {
        post: mapped,
        page: toPageRef(page),
        intel: stored.intel,
        shots: stored.shots,
        frames: stored.frames,
        sprite: spriteUrl === null || layout === null ? null : { url: spriteUrl, ...layout },
        snapshots: snapshots.map((snapshot) => ({
          capturedAt: snapshot.capturedAt.toISOString(),
          views: snapshot.views,
          likes: snapshot.likes,
          comments: snapshot.comments,
          shares: snapshot.shares,
        })),
        task:
          task === undefined ? null : ((await toResearchTasks(db, [task], ctx.live))[0] ?? null),
      };
    },

    async list(workspaceId, query) {
      if ((await ctx.workspace(db, workspaceId)) === null) return null;
      const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
      const sort = query.sort ?? "outlier";
      const key = SORT_KEYS[sort];
      const filters = postFilters(workspaceId, query);
      if (query.cursor !== undefined) {
        const { value, id } = decode(query.cursor);
        filters.push(or(lt(key, value), and(eq(key, value), lt(researchVideos.id, id))));
      }
      const rows = await db
        .select({ post: researchVideos, sortValue: sql<number>`${key}`.mapWith(Number) })
        .from(researchVideos)
        .leftJoin(researchPostIntel, eq(researchPostIntel.videoId, researchVideos.id))
        .where(and(...filters))
        .orderBy(desc(key), desc(researchVideos.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: await toResearchPosts(
          ctx,
          db,
          page.map((r) => r.post),
        ),
        nextCursor:
          rows.length > limit && last !== undefined ? encode(last.sortValue, last.post.id) : null,
      };
    },

    async page(workspaceId, query) {
      if ((await ctx.workspace(db, workspaceId)) === null) return null;
      const key = SORT_KEYS[query.sort ?? "outlier"];
      const where = and(...postFilters(workspaceId, query));
      let lastUpdatedAt: string | null = null;
      const page = await paginate(
        db,
        query,
        async (tx) => {
          const [counted] = await tx
            .select({
              total: sql<number>`count(*)`.mapWith(Number),
              last: sql<Date | null>`max(${researchVideos.metricsAt})`.mapWith(
                (value: string | Date | null) => (value === null ? null : new Date(value)),
              ),
            })
            .from(researchVideos)
            .leftJoin(researchPostIntel, eq(researchPostIntel.videoId, researchVideos.id))
            .where(where);
          lastUpdatedAt = iso(counted?.last ?? null);
          return counted?.total ?? 0;
        },
        async (tx, window) => {
          const rows = await tx
            .select({ post: researchVideos })
            .from(researchVideos)
            .leftJoin(researchPostIntel, eq(researchPostIntel.videoId, researchVideos.id))
            .where(where)
            .orderBy(desc(key), desc(researchVideos.id))
            .limit(window.limit)
            .offset(window.offset);
          return rows.map((r) => r.post);
        },
      );
      return {
        ...page,
        items: await toResearchPosts(ctx, db, page.items),
        lastUpdatedAt,
      };
    },
  };
}
