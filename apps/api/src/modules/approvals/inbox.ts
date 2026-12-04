import {
  APPROVALS_DUE_SOON_MS,
  type ApprovalItem,
  type ApprovalItemsPage,
  type ApprovalsInbox,
  type ApprovalsPageQuery,
  type MissedPostsPage,
  OPEN_POST_STATUSES,
  type ScheduledPost,
} from "@loomcast/contracts";
import { contentItems, type Database, scheduledPosts } from "@loomcast/db";
import { and, asc, count, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { paginate } from "../../lib/pagination";
import { byScheduledAt, loadScheduledPosts } from "../calendar/posts";
import { toContentItem } from "../content";
import type { ItemRow } from "../content/mappers";
import { countItems, selectItems } from "../content/queries";

/** Most items in review the inbox lists. */
export const APPROVALS_MAX_ITEMS = 200;

/** Most missed posts the inbox lists. */
export const APPROVALS_MAX_MISSED = 100;

/**
 * Items in review with their open posts and the nearest of their times (`deadlineAt`), soonest
 * deadline first, items without one last, then the longest waiting; and the missed posts, most
 * recent first.
 */
export async function approvalsInbox(
  executor: Executor,
  filter: { workspaceId?: string },
): Promise<ApprovalsInbox> {
  const inWorkspace = (column: typeof contentItems.workspaceId) =>
    filter.workspaceId === undefined ? undefined : eq(column, filter.workspaceId);

  const rows = await selectItems(executor)
    .where(and(eq(contentItems.state, "review"), inWorkspace(contentItems.workspaceId)))
    .orderBy(asc(contentItems.updatedAt), asc(contentItems.id));
  const items = await withOpenPosts(executor, rows);
  items.sort((a, b) => {
    if (a.deadlineAt !== b.deadlineAt) {
      if (a.deadlineAt === null) return 1;
      if (b.deadlineAt === null) return -1;
      return a.deadlineAt.localeCompare(b.deadlineAt);
    }
    return a.item.updatedAt.localeCompare(b.item.updatedAt) || a.item.id.localeCompare(b.item.id);
  });

  const missedIds = await executor
    .select({ id: scheduledPosts.id })
    .from(scheduledPosts)
    .innerJoin(contentItems, eq(contentItems.id, scheduledPosts.itemId))
    .where(and(eq(scheduledPosts.status, "missed"), inWorkspace(contentItems.workspaceId)))
    .orderBy(desc(scheduledPosts.scheduledAt), desc(scheduledPosts.id))
    .limit(APPROVALS_MAX_MISSED);
  const missed = (
    await loadScheduledPosts(
      executor,
      missedIds.map((row) => row.id),
    )
  ).sort((a, b) => byScheduledAt(b, a));

  return { items: items.slice(0, APPROVALS_MAX_ITEMS), missed };
}

/** The rows as approval entries, each with its open posts in time order and the first one's time. */
async function withOpenPosts(executor: Executor, rows: ItemRow[]): Promise<ApprovalItem[]> {
  const itemIds = rows.map((row) => row.id);
  const openIds =
    itemIds.length === 0
      ? []
      : await executor
          .select({ id: scheduledPosts.id })
          .from(scheduledPosts)
          .where(
            and(
              inArray(scheduledPosts.itemId, itemIds),
              inArray(scheduledPosts.status, [...OPEN_POST_STATUSES]),
            ),
          );
  const postsByItem = new Map<string, ScheduledPost[]>();
  for (const post of (
    await loadScheduledPosts(
      executor,
      openIds.map((row) => row.id),
    )
  ).sort(byScheduledAt)) {
    const list = postsByItem.get(post.itemId) ?? [];
    list.push(post);
    postsByItem.set(post.itemId, list);
  }
  return rows.map((row) => {
    const posts = postsByItem.get(row.id) ?? [];
    return { item: toContentItem(row), deadlineAt: posts[0]?.scheduledAt ?? null, posts };
  });
}

/** The earliest time of the item's open posts: its deadline, null when none is planned. */
const deadlineAt = sql`(
  select min(${scheduledPosts.scheduledAt}) from ${scheduledPosts}
  where ${scheduledPosts.itemId} = ${contentItems.id}
    and ${inArray(scheduledPosts.status, [...OPEN_POST_STATUSES])}
)`;

function waitingConditions(workspaceId: string | undefined): SQL | undefined {
  return and(
    eq(contentItems.state, "review"),
    workspaceId === undefined ? undefined : eq(contentItems.workspaceId, workspaceId),
  );
}

function missedConditions(workspaceId: string | undefined): SQL | undefined {
  return and(
    eq(scheduledPosts.status, "missed"),
    workspaceId === undefined ? undefined : eq(contentItems.workspaceId, workspaceId),
  );
}

async function countMissed(executor: Executor, workspaceId: string | undefined): Promise<number> {
  const [row] = await executor
    .select({ total: count() })
    .from(scheduledPosts)
    .innerJoin(contentItems, eq(contentItems.id, scheduledPosts.itemId))
    .where(missedConditions(workspaceId));
  return row?.total ?? 0;
}

/**
 * One numbered page of the items in review, in the inbox's order, sorted in SQL; open posts are
 * read for the page's items only. `dueSoon` and `missedTotal` are counted in the same snapshot as
 * the page, against `now`.
 */
export async function approvalsInboxPage(
  db: Database,
  query: ApprovalsPageQuery,
  now: Date,
): Promise<ApprovalItemsPage> {
  const where = waitingConditions(query.workspaceId);
  const dueBy = new Date(now.getTime() + APPROVALS_DUE_SOON_MS).toISOString();
  const counts = { dueSoon: 0, missedTotal: 0 };
  const page = await paginate(
    db,
    query,
    async (tx) => {
      const total = await countItems(tx, where);
      counts.dueSoon =
        total === 0
          ? 0
          : await countItems(tx, and(where, sql`${deadlineAt} < ${dueBy}::timestamptz`));
      counts.missedTotal = await countMissed(tx, query.workspaceId);
      return total;
    },
    async (tx, { limit, offset }) => {
      const rows = await selectItems(tx)
        .where(where)
        .orderBy(
          sql`${deadlineAt} asc nulls last`,
          asc(contentItems.updatedAt),
          asc(contentItems.id),
        )
        .limit(limit)
        .offset(offset);
      return withOpenPosts(tx, rows);
    },
  );
  return { ...page, ...counts };
}

/** One numbered page of the missed posts, the most recent first. */
export async function missedPostsPage(
  db: Database,
  query: ApprovalsPageQuery,
): Promise<MissedPostsPage> {
  return paginate(
    db,
    query,
    (tx) => countMissed(tx, query.workspaceId),
    async (tx, { limit, offset }) => {
      const ids = await tx
        .select({ id: scheduledPosts.id })
        .from(scheduledPosts)
        .innerJoin(contentItems, eq(contentItems.id, scheduledPosts.itemId))
        .where(missedConditions(query.workspaceId))
        .orderBy(desc(scheduledPosts.scheduledAt), desc(scheduledPosts.id))
        .limit(limit)
        .offset(offset);
      return (
        await loadScheduledPosts(
          tx,
          ids.map((row) => row.id),
        )
      ).sort((a, b) => byScheduledAt(b, a));
    },
  );
}
