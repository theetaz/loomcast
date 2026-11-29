import type { ApprovalsInbox, ScheduledPost } from "@loomcast/contracts";
import type { StatusTone } from "@loomcast/ui/components/StatusPill";

// What the workspace list says about each workspace, from two app-wide requests (the calendar of
// the coming days and the approvals inbox) rather than one request per workspace.

/** How far ahead the list looks for posts. */
export const ACTIVITY_DAYS = 14;

export interface WorkspaceActivity {
  /** The next open post. */
  next: ScheduledPost | null;
  /** Open posts in the coming `ACTIVITY_DAYS`. */
  upcoming: number;
  /** Items waiting for approval. */
  toReview: number;
}

const EMPTY: WorkspaceActivity = { next: null, upcoming: 0, toReview: 0 };

export function activityByWorkspace(
  posts: readonly ScheduledPost[],
  approvals: ApprovalsInbox | undefined,
  now: number,
): Map<string, WorkspaceActivity> {
  const result = new Map<string, WorkspaceActivity>();
  const entry = (id: string) => {
    let value = result.get(id);
    if (!value) {
      value = { ...EMPTY };
      result.set(id, value);
    }
    return value;
  };
  for (const post of posts) {
    if (post.status !== "queued" && post.status !== "planned") continue;
    if (Date.parse(post.scheduledAt) <= now) continue;
    const value = entry(post.workspaceId);
    value.upcoming += 1;
    if (!value.next || post.scheduledAt < value.next.scheduledAt) value.next = post;
  }
  for (const { item } of approvals?.items ?? []) entry(item.workspaceId).toReview += 1;
  return result;
}

export function activityOf(
  map: ReadonlyMap<string, WorkspaceActivity>,
  workspaceId: string,
): WorkspaceActivity {
  return map.get(workspaceId) ?? EMPTY;
}

/** The status a row ends with: a decision waiting, posts on the way, or nothing planned. */
export function activityStatus(activity: WorkspaceActivity): { tone: StatusTone; label: string } {
  if (activity.toReview > 0) return { tone: "amber", label: `${activity.toReview} to review` };
  if (activity.upcoming > 0) {
    return {
      tone: "green",
      label: `${activity.upcoming} ${activity.upcoming === 1 ? "post" : "posts"} planned`,
    };
  }
  return { tone: "gray", label: "Nothing planned" };
}
