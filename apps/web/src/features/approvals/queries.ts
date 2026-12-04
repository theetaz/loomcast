import {
  APPROVALS_DUE_SOON_MS,
  type ApprovalItem,
  type ApprovalItemsPage,
  type ApprovalsInbox,
  type ContentItem,
  type CreateReviewRequest,
  type MissedPostsPage,
  REVIEW_DECISION_STATES,
  type ScheduledPost,
} from "@loomcast/contracts";
import {
  type QueryClient,
  type QueryKey,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { applyPost } from "@/features/calendar/queries";
import { useChangesRequestedToast } from "@/features/content-item/landing";
import { upsertContentItem } from "@/features/library/queries";
import { api, errorMessage, isApiError } from "@/lib/api";
import { useLiveEvent, useLiveReconnect } from "@/lib/live";
import type { PageSize } from "@/lib/page-search";

/** Rows per page of the Review lists when the address names none. */
export const APPROVALS_PAGE_SIZE_DEFAULT: PageSize = 15;

/**
 * The whole inbox (`approvals.inbox`, at most 200 items: the Overview and the video page read it)
 * and the numbered pages of the Review page's two lists (the sidebar's Review count reads the
 * first page of To review).
 */
export const approvalsKeys = {
  all: ["approvals"] as const,
  inboxes: ["approvals", "inbox"] as const,
  inbox: (workspaceId: string | null) => ["approvals", "inbox", workspaceId ?? "all"] as const,
  pages: ["approvals", "page"] as const,
  waitingPages: ["approvals", "page", "waiting"] as const,
  waitingPage: (workspaceId: string, page: number, pageSize: number) =>
    ["approvals", "page", "waiting", workspaceId, page, pageSize] as const,
  missedPages: ["approvals", "page", "missed"] as const,
  missedPage: (workspaceId: string, page: number, pageSize: number) =>
    ["approvals", "page", "missed", workspaceId, page, pageSize] as const,
};

export function approvalsQueryOptions(workspaceId: string | null) {
  return queryOptions({
    queryKey: approvalsKeys.inbox(workspaceId),
    queryFn: ({ signal }) =>
      api.request("approvals.inbox", {
        query: workspaceId ? { workspaceId } : {},
        signal,
      }),
    // Decisions taken elsewhere while the inbox was closed show when it opens again.
    staleTime: 0,
  });
}

/**
 * One numbered page of the workspace's videos in review, in the inbox's order, with the number due
 * within a day and the number of missed posts.
 */
export function approvalsPageQueryOptions(workspaceId: string, page: number, pageSize: number) {
  return queryOptions({
    queryKey: approvalsKeys.waitingPage(workspaceId, page, pageSize),
    queryFn: ({ signal }) =>
      api.request("approvals.inboxPage", { query: { workspaceId, page, pageSize }, signal }),
    staleTime: 0,
  });
}

/** One numbered page of the workspace's missed posts, the most recent first. */
export function missedPostsPageQueryOptions(workspaceId: string, page: number, pageSize: number) {
  return queryOptions({
    queryKey: approvalsKeys.missedPage(workspaceId, page, pageSize),
    queryFn: ({ signal }) =>
      api.request("approvals.missedPage", { query: { workspaceId, page, pageSize }, signal }),
    staleTime: 0,
  });
}

/**
 * The API's order: the nearest deadline first, items without one last, then the longest waiting
 * (`updatedAt`), then by id.
 */
export function compareApprovals(a: ApprovalItem, b: ApprovalItem): number {
  if (a.deadlineAt !== b.deadlineAt) {
    if (a.deadlineAt === null) return 1;
    if (b.deadlineAt === null) return -1;
    return a.deadlineAt.localeCompare(b.deadlineAt);
  }
  return a.item.updatedAt.localeCompare(b.item.updatedAt) || a.item.id.localeCompare(b.item.id);
}

/** Missed posts, the most recent first. */
export function compareMissed(a: ScheduledPost, b: ScheduledPost): number {
  return b.scheduledAt.localeCompare(a.scheduledAt) || b.id.localeCompare(a.id);
}

function updateInboxes(
  queryClient: QueryClient,
  update: (inbox: ApprovalsInbox) => ApprovalsInbox,
) {
  for (const [queryKey, data] of queryClient.getQueriesData<ApprovalsInbox>({
    queryKey: approvalsKeys.inboxes,
  })) {
    if (!data) continue;
    const next = update(data);
    if (next !== data) queryClient.setQueryData(queryKey, next);
  }
}

function invalidateInboxes(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: approvalsKeys.all });
}

/** Whether a cached page (`[..., workspaceId, page, size]`) lists the workspace's rows. */
function pageInScope(queryKey: QueryKey, workspaceId: string): boolean {
  return queryKey[3] === workspaceId;
}

/** Reads the workspace's pages of one list again: the rows after a removed one move up. */
function refetchPages(queryClient: QueryClient, list: QueryKey, workspaceId: string) {
  void queryClient.invalidateQueries({
    queryKey: list,
    predicate: (query) => pageInScope(query.queryKey, workspaceId),
  });
}

/** Whether the item's first slot is within a day (or has passed), as the page's `dueSoon` counts. */
function isDueSoon(entry: ApprovalItem, now: number): boolean {
  return entry.deadlineAt !== null && Date.parse(entry.deadlineAt) - now < APPROVALS_DUE_SOON_MS;
}

/** A page without one of its rows: the total and counts drop with it until the page is read again. */
function withoutRow<
  T,
  P extends { items: T[]; total: number; pageSize: number; pageCount: number },
>(page: P, keep: (row: T) => boolean): P {
  const items = page.items.filter(keep);
  const total = Math.max(0, page.total - (page.items.length - items.length));
  return { ...page, items, total, pageCount: Math.max(1, Math.ceil(total / page.pageSize)) };
}

/** States an item lands in when a decision takes it out of review. */
const DECIDED_STATES = new Set<string>(Object.values(REVIEW_DECISION_STATES));

/**
 * An item on the Review page's pages: still in review, it is replaced where it is; out of review,
 * it leaves its page at once and the pages are read again, so the next rows move up and the counts
 * follow. An item new to review, or one decided on another page, reads the pages again too.
 */
function applyToApprovalPages(queryClient: QueryClient, item: ContentItem) {
  let refetch = false;
  const now = Date.now();
  for (const [queryKey, data] of queryClient.getQueriesData<ApprovalItemsPage>({
    queryKey: approvalsKeys.waitingPages,
  })) {
    if (!data || !pageInScope(queryKey, item.workspaceId)) continue;
    const cached = data.items.find((entry) => entry.item.id === item.id);
    if (!cached) {
      if (item.state === "review" || DECIDED_STATES.has(item.state)) refetch = true;
      continue;
    }
    if (cached.item.updatedAt > item.updatedAt) continue;
    if (item.state !== "review") {
      const next = withoutRow(data, (entry: ApprovalItem) => entry.item.id !== item.id);
      queryClient.setQueryData<ApprovalItemsPage>(queryKey, {
        ...next,
        dueSoon: Math.max(0, data.dueSoon - (isDueSoon(cached, now) ? 1 : 0)),
      });
      refetch = true;
    } else {
      queryClient.setQueryData<ApprovalItemsPage>(
        queryKey,
        {
          ...data,
          items: data.items.map((entry) =>
            entry.item.id === item.id ? { ...entry, item } : entry,
          ),
        },
        { updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0 },
      );
    }
  }
  if (refetch) refetchPages(queryClient, approvalsKeys.waitingPages, item.workspaceId);
}

/**
 * A changed post on the Review page's pages: a missed post that moved on leaves its page, and the
 * missed pages and counts are read again; a newly missed post, or a post of a video on a page (its
 * deadline, and so its place, may move), reads the pages again.
 */
function applyPostToApprovalPages(queryClient: QueryClient, post: ScheduledPost) {
  let refetchMissed = false;
  let refetchWaiting = false;
  for (const [queryKey, data] of queryClient.getQueriesData<MissedPostsPage>({
    queryKey: approvalsKeys.missedPages,
  })) {
    if (!data || !pageInScope(queryKey, post.workspaceId)) continue;
    const listed = data.items.find((entry) => entry.id === post.id);
    if (listed && post.status !== "missed") {
      queryClient.setQueryData<MissedPostsPage>(
        queryKey,
        withoutRow(data, (entry: ScheduledPost) => entry.id !== post.id),
      );
      refetchMissed = true;
    } else if (listed) {
      queryClient.setQueryData<MissedPostsPage>(
        queryKey,
        { ...data, items: data.items.map((entry) => (entry.id === post.id ? post : entry)) },
        { updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0 },
      );
    } else if (post.status === "missed") {
      refetchMissed = true;
    }
  }
  for (const [queryKey, data] of queryClient.getQueriesData<ApprovalItemsPage>({
    queryKey: approvalsKeys.waitingPages,
  })) {
    if (!data || !pageInScope(queryKey, post.workspaceId)) continue;
    if (post.status === "missed" || data.items.some((entry) => entry.item.id === post.itemId)) {
      refetchWaiting = true;
    }
  }
  if (refetchMissed) refetchPages(queryClient, approvalsKeys.missedPages, post.workspaceId);
  // The missed count rides on the waiting pages.
  if (refetchMissed || refetchWaiting) {
    refetchPages(queryClient, approvalsKeys.waitingPages, post.workspaceId);
  }
}

/** Drops an item that left review from every loaded inbox. */
export function removeApprovalItem(queryClient: QueryClient, itemId: string) {
  updateInboxes(queryClient, (inbox) =>
    inbox.items.some((entry) => entry.item.id === itemId)
      ? { ...inbox, items: inbox.items.filter((entry) => entry.item.id !== itemId) }
      : inbox,
  );
}

/**
 * An item from the API or a live event: still in review, it replaces the cached copy; out of
 * review, it leaves. An item new to review refetches, since only the server knows its deadline.
 * The Review page's numbered pages follow the same rules.
 */
export function applyApprovalItem(queryClient: QueryClient, item: ContentItem) {
  let unknown = false;
  updateInboxes(queryClient, (inbox) => {
    const cached = inbox.items.find((entry) => entry.item.id === item.id);
    if (!cached) {
      if (item.state === "review") unknown = true;
      return inbox;
    }
    if (cached.item.updatedAt > item.updatedAt) return inbox;
    if (item.state !== "review") {
      return { ...inbox, items: inbox.items.filter((entry) => entry.item.id !== item.id) };
    }
    return {
      ...inbox,
      items: inbox.items.map((entry) => (entry.item.id === item.id ? { ...entry, item } : entry)),
    };
  });
  if (unknown) void queryClient.invalidateQueries({ queryKey: approvalsKeys.inboxes });
  applyToApprovalPages(queryClient, item);
}

/**
 * A changed post: a missed post leaves the missed list once it moves on; a newly missed post, or
 * a post of an item waiting for approval (its deadline may move), refetches. The Review page's
 * numbered pages follow the same rules.
 */
export function applyApprovalPost(queryClient: QueryClient, post: ScheduledPost) {
  let refetch = false;
  updateInboxes(queryClient, (inbox) => {
    const listed = inbox.missed.find((entry) => entry.id === post.id);
    if (listed && post.status !== "missed") {
      return { ...inbox, missed: inbox.missed.filter((entry) => entry.id !== post.id) };
    }
    if (listed) {
      return {
        ...inbox,
        missed: inbox.missed.map((entry) => (entry.id === post.id ? post : entry)),
      };
    }
    if (post.status === "missed" || inbox.items.some((entry) => entry.item.id === post.itemId)) {
      refetch = true;
    }
    return inbox;
  });
  if (refetch) void queryClient.invalidateQueries({ queryKey: approvalsKeys.inboxes });
  applyPostToApprovalPages(queryClient, post);
}

/** Keeps the inbox and the Review page's pages current with item and post events while open. */
export function useApprovalsLive() {
  const queryClient = useQueryClient();
  useLiveEvent("content.item.created", (event) =>
    applyApprovalItem(queryClient, event.payload.item),
  );
  useLiveEvent("content.item.updated", (event) =>
    applyApprovalItem(queryClient, event.payload.item),
  );
  useLiveEvent("post.updated", (event) => applyApprovalPost(queryClient, event.payload.post));
  useLiveReconnect(() => invalidateInboxes(queryClient));
}

export type Decision =
  | { item: ContentItem; decision: "approve" }
  | { item: ContentItem; decision: "reject" }
  | { item: ContentItem; decision: "request_changes"; comment: string; enqueueRevision: boolean };

function reviewBody(input: Decision): CreateReviewRequest {
  return input.decision === "request_changes"
    ? {
        versionId: input.item.currentVersionId,
        decision: "request_changes",
        comment: input.comment,
        enqueueRevision: input.enqueueRevision,
      }
    : { versionId: input.item.currentVersionId, decision: input.decision };
}

/** What a failed decision says; a `409` means the list showed an older version. */
export function decisionErrorMessage(error: unknown): string {
  return isApiError(error, 409)
    ? "The video changed since the list loaded. It now shows the latest version."
    : errorMessage(error);
}

/**
 * Approves an item, rejects it (which archives it) or asks for changes, on the version the inbox
 * shows. The item leaves every inbox and the Review page's page it is on (the pages are read
 * again, so the next rows move up); a `409` (a newer version, or decided elsewhere) refetches.
 * Several decisions can run at once through `mutateAsync`.
 *
 * The outcome toasts live here, not in a caller's callbacks: the row unmounts as soon as its item
 * leaves the inbox (from this cache update or from the live stream, which can arrive before the
 * response), and an unmounted row's callbacks never run. A request for changes toasts with
 * **Show on board**. Only a failed approval toasts its error: the request-changes form and the
 * Reject confirmation show theirs in place.
 */
export function useDecide() {
  const queryClient = useQueryClient();
  const changesRequested = useChangesRequestedToast();
  return useMutation({
    mutationFn: (input: Decision) =>
      api.request("reviews.create", { params: { id: input.item.id }, body: reviewBody(input) }),
    onSuccess: ({ item }, input) => {
      if (input.decision === "request_changes") changesRequested(input.item);
      else {
        toast.success(input.decision === "approve" ? "Approved" : "Rejected", {
          description: input.item.title,
        });
      }
      applyApprovalItem(queryClient, item);
      upsertContentItem(queryClient, item);
      // A request for changes may have queued a revision.
      void queryClient.invalidateQueries({ queryKey: ["content", "detail", item.id] });
    },
    onError: (error, input) => {
      if (input.decision === "approve") {
        toast.error("Couldn't approve", { description: decisionErrorMessage(error) });
      }
      if (isApiError(error, 409) || isApiError(error, 404)) invalidateInboxes(queryClient);
    },
  });
}

export interface RescheduleMissedInput {
  post: ScheduledPost;
  scheduledAt: string;
}

/** Gives a missed post a new time. It waits again (queued, or planned until approved). */
export function useRescheduleMissed() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ post, scheduledAt }: RescheduleMissedInput) =>
      api.request("scheduledPosts.reschedule", {
        params: { id: post.id },
        body: { scheduledAt, expectedUpdatedAt: post.updatedAt },
      }),
    onSuccess: (post) => {
      applyApprovalPost(queryClient, post);
      applyPost(queryClient, post);
    },
    onError: (error) => {
      if (isApiError(error, 409) || isApiError(error, 404)) invalidateInboxes(queryClient);
    },
  });
}
