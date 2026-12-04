import {
  APPROVALS_DUE_SOON_MS,
  type ApiError,
  type ApprovalItem,
  ApprovalsPageQuerySchema,
  ApprovalsQuerySchema,
  DEFAULT_PAGE_SIZE,
  type OffsetPage,
  routes,
  type ScheduledPost,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { MockDb } from "./db";

// `GET /api/approvals` and its numbered pages, following the approvals module of the API: items
// in review with their open posts and the earliest of their times, and the missed posts.

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

function apiError(status: number, code: string, message: string) {
  return HttpResponse.json<ApiError>({ error: { code, message } }, { status });
}

/** Most items in review the inbox lists, as in the API. */
const MAX_ITEMS = 200;
/** Most missed posts the inbox lists, as in the API. */
const MAX_MISSED = 100;

/** A post as the API joins it: with its item's current title, state, format and poster. */
function joined(db: MockDb, post: ScheduledPost): ScheduledPost {
  const item = db.contentItems.find((entry) => entry.id === post.itemId);
  return item
    ? {
        ...post,
        item: {
          title: item.title,
          state: item.state,
          format: item.format,
          posterAssetId: item.posterAssetId,
          preview: item.preview,
        },
      }
    : { ...post };
}

const byTime = (a: ScheduledPost, b: ScheduledPost) =>
  a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id);

/** Every item in review of the scope, in the inbox's order. */
function waiting(db: MockDb, workspaceId: string | undefined): ApprovalItem[] {
  return db.contentItems
    .filter((item) => item.state === "review" && (!workspaceId || item.workspaceId === workspaceId))
    .map((item) => {
      const posts = db.posts
        .filter(
          (post) =>
            post.itemId === item.id && (post.status === "planned" || post.status === "queued"),
        )
        .sort(byTime)
        .map((post) => joined(db, post));
      return { item: { ...item }, deadlineAt: posts[0]?.scheduledAt ?? null, posts };
    })
    .sort((a, b) => {
      if (a.deadlineAt !== b.deadlineAt) {
        if (a.deadlineAt === null) return 1;
        if (b.deadlineAt === null) return -1;
        return a.deadlineAt.localeCompare(b.deadlineAt);
      }
      return a.item.updatedAt.localeCompare(b.item.updatedAt) || a.item.id.localeCompare(b.item.id);
    });
}

/** Every missed post of the scope, the most recent first. */
function missedPosts(db: MockDb, workspaceId: string | undefined): ScheduledPost[] {
  return db.posts
    .filter(
      (post) => post.status === "missed" && (!workspaceId || post.workspaceId === workspaceId),
    )
    .sort((a, b) => byTime(b, a))
    .map((post) => joined(db, post));
}

/** One numbered page of `all`; a page past the end answers the last one. */
function pageOf<T>(all: T[], query: { page?: number; pageSize?: number }): OffsetPage<T> {
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(all.length / pageSize));
  const page = Math.min(query.page ?? 1, pageCount);
  return {
    items: all.slice((page - 1) * pageSize, page * pageSize),
    total: all.length,
    page,
    pageSize,
    pageCount,
  };
}

export function createApprovalHandlers(db: MockDb) {
  return [
    http.get(path("approvals.inbox"), ({ request }) => {
      if (!db.signedIn) return apiError(401, "unauthorized", "Sign in to continue.");
      const url = new URL(request.url);
      const parsed = ApprovalsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return apiError(400, "validation_failed", "The request is not valid.");
      const { workspaceId } = parsed.data;
      return HttpResponse.json({
        items: waiting(db, workspaceId).slice(0, MAX_ITEMS),
        missed: missedPosts(db, workspaceId).slice(0, MAX_MISSED),
      });
    }),

    http.get(path("approvals.inboxPage"), ({ request }) => {
      if (!db.signedIn) return apiError(401, "unauthorized", "Sign in to continue.");
      const url = new URL(request.url);
      const parsed = ApprovalsPageQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return apiError(400, "validation_failed", "The request is not valid.");
      const all = waiting(db, parsed.data.workspaceId);
      const dueBy = Date.now() + APPROVALS_DUE_SOON_MS;
      return HttpResponse.json({
        ...pageOf(all, parsed.data),
        dueSoon: all.filter((entry) => entry.deadlineAt && Date.parse(entry.deadlineAt) < dueBy)
          .length,
        missedTotal: missedPosts(db, parsed.data.workspaceId).length,
      });
    }),

    http.get(path("approvals.missedPage"), ({ request }) => {
      if (!db.signedIn) return apiError(401, "unauthorized", "Sign in to continue.");
      const url = new URL(request.url);
      const parsed = ApprovalsPageQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return apiError(400, "validation_failed", "The request is not valid.");
      return HttpResponse.json(pageOf(missedPosts(db, parsed.data.workspaceId), parsed.data));
    }),
  ];
}
