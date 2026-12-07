import {
  type CursorPage,
  RESEARCH_EVENT_DATA,
  RESEARCH_EVENT_GROUPS,
  RESEARCH_PLATFORMS,
  type ResearchEvent,
  type ResearchEventData,
  type ResearchEventKind,
  type ResearchEventsQuery,
  type ResearchPlatform,
} from "@loomcast/contracts";
import {
  devices,
  type ResearchEventRow,
  researchAccounts,
  researchEvents,
  researchPostIntel,
  researchVideos,
  users,
} from "@loomcast/db";
import { and, desc, eq, gte, inArray, lt, or, type SQL } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { isId, type ResearchContext } from "./context";
import { decodeCursor, encodeCursor } from "./tasks";

// The research activity feed (`research_events`). Each row is written in the transaction that made
// the change, through `recordResearchEvent`, and published as `research.event.created` once that
// transaction commits. To add a kind, see `packages/contracts/src/research/events.ts`.

const DEFAULT_LIMIT = 50;
/** Longest caption an event keeps in its words. */
const CAPTION_WORDS = 200;

/** One event to write. `data` is checked against the kind's schema before it is stored. */
export interface ResearchEventInput<K extends ResearchEventKind = ResearchEventKind> {
  workspaceId: string;
  kind: K;
  data: ResearchEventData<K>;
  pageId?: string | null | undefined;
  postId?: string | null | undefined;
  taskId?: string | null | undefined;
  deviceId?: string | null | undefined;
  actorId?: string | null | undefined;
  at?: Date | undefined;
}

/** A caption cut to the words an event keeps, or null. */
export function eventCaption(caption: string | null | undefined): string | null {
  if (caption === null || caption === undefined) return null;
  const text = caption.replace(/\s+/g, " ").trim();
  if (text === "") return null;
  return text.length <= CAPTION_WORDS ? text : `${text.slice(0, CAPTION_WORDS - 1)}…`;
}

/** A failure's code and message, as an event keeps them. */
export function eventReason(error: { code?: string; message?: string } | null | undefined): {
  code: string;
  message: string;
} {
  return {
    code: (error?.code ?? "failed").slice(0, 80),
    message: (error?.message ?? "It failed.").slice(0, 500),
  };
}

/**
 * Writes one event in `executor` and publishes it once that commits. An event whose data does
 * not fit its kind is logged and dropped: the feed never fails the change it describes.
 */
export async function recordResearchEvent<K extends ResearchEventKind>(
  ctx: ResearchContext,
  executor: Executor,
  input: ResearchEventInput<K>,
): Promise<void> {
  const parsed = RESEARCH_EVENT_DATA[input.kind].safeParse(input.data);
  if (!parsed.success) {
    ctx.logger.warn(
      { kind: input.kind, issues: parsed.error.issues.slice(0, 3) },
      "research event dropped",
    );
    return;
  }
  const [row] = await executor
    .insert(researchEvents)
    .values({
      workspaceId: input.workspaceId,
      kind: input.kind,
      at: input.at ?? ctx.clock.now(),
      accountId: input.pageId ?? null,
      videoId: input.postId ?? null,
      taskId: input.taskId ?? null,
      deviceId: input.deviceId ?? null,
      actorId: input.actorId ?? null,
      data: parsed.data as Record<string, unknown>,
    })
    .returning();
  if (row === undefined) return;
  ctx.defer(executor, `research event ${row.id}`, async () => {
    const [event] = await toResearchEvents(ctx, ctx.db, [row]);
    if (event !== undefined) {
      ctx.deps.bus.publish({ type: "research.event.created", payload: { event } });
    }
  });
}

/** Whether the workspace already has an event of `kind` since `since` (one budget hit a day). */
export async function hasEventSince(
  executor: Executor,
  workspaceId: string,
  kind: ResearchEventKind,
  since: Date,
  match?: (data: Record<string, unknown>) => boolean,
): Promise<boolean> {
  const rows = await executor
    .select({ data: researchEvents.data })
    .from(researchEvents)
    .where(
      and(
        eq(researchEvents.workspaceId, workspaceId),
        eq(researchEvents.kind, kind),
        gte(researchEvents.at, since),
      ),
    )
    .limit(20);
  return rows.some((row) => match === undefined || match(row.data));
}

function isPlatform(value: string | null): value is ResearchPlatform {
  return value !== null && (RESEARCH_PLATFORMS as readonly string[]).includes(value);
}

function words(data: Record<string, unknown>, key: string): string | null {
  const value = data[key];
  return typeof value === "string" ? value : null;
}

/** Events with the pages, posts, Macs and people they name, in the order given. */
export async function toResearchEvents(
  ctx: ResearchContext,
  executor: Executor,
  rows: readonly ResearchEventRow[],
): Promise<ResearchEvent[]> {
  if (rows.length === 0) return [];
  const ids = <T extends string | null>(values: T[]) =>
    [...new Set(values.filter((value): value is NonNullable<T> => value !== null))] as string[];
  const pageIds = ids(rows.map((row) => row.accountId));
  const postIds = ids(rows.map((row) => row.videoId));
  const deviceIds = ids(rows.map((row) => row.deviceId));
  const actorIds = ids(rows.map((row) => row.actorId));
  const [pageRows, postRows, deviceRows, actorRows] = await Promise.all([
    pageIds.length === 0
      ? Promise.resolve([])
      : executor
          .select({
            id: researchAccounts.id,
            platform: researchAccounts.platform,
            handle: researchAccounts.handle,
            displayName: researchAccounts.displayName,
            avatarAssetId: researchAccounts.avatarAssetId,
          })
          .from(researchAccounts)
          .where(inArray(researchAccounts.id, pageIds)),
    postIds.length === 0
      ? Promise.resolve([])
      : executor
          .select({
            id: researchVideos.id,
            url: researchVideos.url,
            caption: researchVideos.caption,
            outlierScore: researchVideos.outlierScore,
            views: researchVideos.views,
            thumbnailAssetId: researchVideos.thumbnailAssetId,
            coverAssetId: researchPostIntel.coverAssetId,
          })
          .from(researchVideos)
          .leftJoin(researchPostIntel, eq(researchPostIntel.videoId, researchVideos.id))
          .where(inArray(researchVideos.id, postIds)),
    deviceIds.length === 0
      ? Promise.resolve([])
      : executor
          .select({ id: devices.id, name: devices.name })
          .from(devices)
          .where(inArray(devices.id, deviceIds)),
    actorIds.length === 0
      ? Promise.resolve([])
      : executor
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, actorIds)),
  ]);
  const avatarBy = new Map(
    await Promise.all(
      pageRows.map(async (page) => [page.id, await ctx.sign(page.avatarAssetId)] as const),
    ),
  );
  const thumbBy = new Map(
    await Promise.all(
      postRows.map(
        async (post) =>
          [post.id, await ctx.sign(post.thumbnailAssetId ?? post.coverAssetId)] as const,
      ),
    ),
  );
  const pageBy = new Map(pageRows.map((page) => [page.id, page]));
  const postBy = new Map(postRows.map((post) => [post.id, post]));
  const deviceBy = new Map(deviceRows.map((device) => [device.id, device]));
  const actorBy = new Map(actorRows.map((actor) => [actor.id, actor]));
  return rows.map((row) => {
    const page = row.accountId === null ? undefined : pageBy.get(row.accountId);
    const handle = words(row.data, "handle");
    const platform = words(row.data, "platform");
    const post = row.videoId === null ? undefined : postBy.get(row.videoId);
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      kind: row.kind,
      at: row.at.toISOString(),
      page:
        page !== undefined
          ? {
              id: page.id,
              platform: page.platform,
              handle: page.handle,
              displayName: page.displayName,
              avatarUrl: avatarBy.get(page.id) ?? null,
            }
          : handle !== null && isPlatform(platform)
            ? {
                id: null,
                platform,
                handle,
                displayName: null,
                avatarUrl: null,
              }
            : null,
      post:
        post === undefined
          ? null
          : {
              id: post.id,
              url: post.url,
              caption: eventCaption(post.caption),
              thumbnailUrl: thumbBy.get(post.id) ?? null,
              outlierScore: post.outlierScore,
              views: post.views,
            },
      device: row.deviceId === null ? null : (deviceBy.get(row.deviceId) ?? null),
      actor: row.actorId === null ? null : (actorBy.get(row.actorId) ?? null),
      taskId: row.taskId,
      data: row.data,
    };
  });
}

/** `research.events.list`: the feed, newest first, by `(at, id)`. Null for no workspace. */
export async function listResearchEvents(
  ctx: ResearchContext,
  workspaceId: string,
  query: ResearchEventsQuery,
): Promise<CursorPage<ResearchEvent> | null> {
  const { db } = ctx;
  if ((await ctx.workspace(db, workspaceId)) === null) return null;
  const limit = query.limit ?? DEFAULT_LIMIT;
  const filters: (SQL | undefined)[] = [eq(researchEvents.workspaceId, workspaceId)];
  if (query.groups !== undefined) {
    const kinds = query.groups.flatMap((group) => [...RESEARCH_EVENT_GROUPS[group]]);
    filters.push(inArray(researchEvents.kind, kinds));
  }
  if (query.pageId !== undefined) {
    if (!isId(query.pageId)) return { items: [], nextCursor: null };
    filters.push(eq(researchEvents.accountId, query.pageId));
  }
  if (query.deviceId !== undefined) {
    if (!isId(query.deviceId)) return { items: [], nextCursor: null };
    filters.push(eq(researchEvents.deviceId, query.deviceId));
  }
  const cursor = decodeCursor(query.cursor);
  if (cursor !== null) {
    filters.push(
      or(
        lt(researchEvents.at, cursor.at),
        and(eq(researchEvents.at, cursor.at), lt(researchEvents.id, cursor.id)),
      ),
    );
  }
  const rows = await db
    .select()
    .from(researchEvents)
    .where(and(...filters))
    .orderBy(desc(researchEvents.at), desc(researchEvents.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: await toResearchEvents(ctx, db, page),
    nextCursor: rows.length > limit && last !== undefined ? encodeCursor(last.at, last.id) : null,
  };
}
