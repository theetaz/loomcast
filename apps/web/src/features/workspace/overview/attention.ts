import type {
  ApprovalsInbox,
  Channel,
  ContentProgress,
  Device,
  ItemPreview,
  PostFormat,
  ScheduledPost,
} from "@loomcast/contracts";
import { PROGRESS_STEP_LABELS } from "@loomcast/contracts";
import type { StatusTone } from "@loomcast/ui/components/StatusPill";
import { platformLabel } from "@/features/channels/platforms";
import { formatRelative } from "@/lib/format";

// What needs a person on the Overview, built only from signals the app already has: items waiting
// for approval, missed and failed posts, channels to reconnect or connect, the studio agent and
// failed production steps. Nothing is listed without a record behind it.

export type AttentionKind =
  | "approvals"
  | "missed"
  | "failed-posts"
  | "reconnect"
  | "no-channel"
  | "studio"
  | "production";

/** Where an entry leads. */
export type AttentionTarget =
  | "review"
  | "missed"
  | "calendar"
  | "channels"
  | "devices"
  | "production";

export interface AttentionThumb {
  itemId: string;
  preview: ItemPreview | null;
  format: PostFormat;
  title: string;
}

export interface AttentionEntry {
  id: string;
  kind: AttentionKind;
  tone: StatusTone | null;
  title: string;
  text: string;
  target: AttentionTarget;
  thumbs?: AttentionThumb[];
}

export interface AttentionInput {
  approvals?: ApprovalsInbox | undefined;
  /** Posts of the range on screen; failed ones are listed. */
  posts?: readonly ScheduledPost[] | undefined;
  channels?: readonly Channel[] | undefined;
  devices?: readonly Device[] | undefined;
  progress?: readonly ContentProgress[] | undefined;
  now: number;
}

const MAX_THUMBS = 5;

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function quoted(title: string): string {
  return `“${title}”`;
}

function lastSeen(devices: readonly Device[]): string | null {
  let latest: string | null = null;
  for (const device of devices) {
    if (device.lastSeenAt && (!latest || device.lastSeenAt > latest)) latest = device.lastSeenAt;
  }
  return latest;
}

/** The entries in order of urgency: what breaks publishing first, then decisions, then setup. */
export function attentionEntries(input: AttentionInput): AttentionEntry[] {
  const entries: AttentionEntry[] = [];
  const { approvals, posts, channels, devices, progress, now } = input;

  const failedPosts = (posts ?? []).filter((post) => post.status === "failed");
  if (failedPosts.length > 0) {
    const first = failedPosts[0] as ScheduledPost;
    entries.push({
      id: "failed-posts",
      kind: "failed-posts",
      tone: "red",
      title:
        failedPosts.length === 1
          ? "A post didn't publish"
          : `${plural(failedPosts.length, "post")} didn't publish`,
      text: `${quoted(first.item.title)} on ${platformLabel(first.platform)}${
        first.lastError ? `: ${first.lastError.message}` : "."
      }`,
      target: "calendar",
    });
  }

  const missed = approvals?.missed ?? [];
  if (missed.length > 0) {
    const first = missed[0] as ScheduledPost;
    entries.push({
      id: "missed",
      kind: "missed",
      tone: "red",
      title:
        missed.length === 1
          ? "A post missed its time"
          : `${plural(missed.length, "post")} missed their time`,
      text: `${quoted(first.item.title)} was never approved. Reschedule it or let it go.`,
      target: "missed",
    });
  }

  const waiting = approvals?.items ?? [];
  if (waiting.length > 0) {
    const first = waiting[0];
    const due = first?.deadlineAt;
    entries.push({
      id: "approvals",
      kind: "approvals",
      tone: "amber",
      title: waiting.length === 1 ? "Review 1 item" : `Review ${waiting.length} items`,
      text: first
        ? due
          ? `${quoted(first.item.title)} is slotted ${formatRelative(due, now)} and still needs approval.`
          : `${quoted(first.item.title)} is waiting for a decision.`
        : "",
      target: "review",
      thumbs: waiting.slice(0, MAX_THUMBS).map(({ item }) => ({
        itemId: item.id,
        preview: item.preview,
        format: item.format,
        title: item.title,
      })),
    });
  }

  const studio = devices ?? [];
  if (studio.length > 0 && !studio.some((device) => device.online)) {
    const seen = lastSeen(studio);
    const when = seen ? formatRelative(seen, now) : "a while ago";
    entries.push({
      id: "studio",
      kind: "studio",
      tone: "red",
      title: "Studio agent is offline",
      text:
        studio.length === 1
          ? `${(studio[0] as Device).name} was last seen ${when}. Production jobs wait until it reconnects.`
          : `None of the ${studio.length} paired agents is online; the last was seen ${when}.`,
      target: "devices",
    });
  }

  const failedSteps = (progress ?? []).filter(
    (item) => item.health === "failed" && item.itemState !== "archived",
  );
  if (failedSteps.length > 0) {
    const first = failedSteps[0] as ContentProgress;
    const step = first.steps.find((candidate) => candidate.status === "failed");
    entries.push({
      id: "production",
      kind: "production",
      tone: "red",
      title:
        failedSteps.length === 1
          ? "A production step failed"
          : `${plural(failedSteps.length, "production step")} failed`,
      text: `${quoted(first.title)} stopped at ${
        step ? PROGRESS_STEP_LABELS[step.key].toLowerCase() : "a step"
      }.`,
      target: "production",
    });
  }

  for (const channel of channels ?? []) {
    if (channel.status !== "needs_reauth") continue;
    entries.push({
      id: `reconnect-${channel.id}`,
      kind: "reconnect",
      tone: "amber",
      title: `Reconnect ${channel.displayName}`,
      text: `${platformLabel(channel.platform)} refused the stored sign-in. Posts can't go out until it is reconnected.`,
      target: "channels",
    });
  }

  if (channels && channels.length === 0) {
    entries.push({
      id: "no-channel",
      kind: "no-channel",
      tone: null,
      title: "No channel yet",
      text: "Connect an account before anything can be scheduled.",
      target: "channels",
    });
  }

  return entries;
}
