import {
  type PortfolioTask,
  PROGRESS_STEP_LABELS,
  toLocalDateTime,
  type Workspace,
} from "@loomcast/contracts";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { formatFullCount, plural } from "@/features/analytics/format";
import { platformLabel } from "@/features/channels/platforms";
import { formatRelative, formatWhen } from "@/lib/format";

// The words for a portfolio task. The server sends facts (a kind, a count, the first item); these
// turn them into a title, one line of context and the page that fixes it. Item titles and
// platform errors are data and only ever rendered as text.

/** "Sat 5 Dec", in the workspace's time zone. */
export function formatUntil(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone,
    }).format(Date.parse(iso));
  } catch {
    return "";
  }
}

/** "26 hours", "3 days". */
export function formatSilence(hours: number): string {
  return hours < 48 ? plural(hours, "hour") : plural(Math.floor(hours / 24), "day");
}

const quoted = (title: string | null) => (title ? `“${title}”` : "An item");

export interface TaskCopy {
  title: string;
  text: string;
  /** A shorter phrase for a table cell or a card: the title, mostly. */
  reason: string;
}

export function taskCopy(task: PortfolioTask, workspace: Workspace, now: number): TaskCopy {
  const { subject, count } = task;
  const zone = workspace.timeZone;
  switch (task.kind) {
    case "failed-posts": {
      const title =
        count === 1 ? "A post didn't publish" : `${formatFullCount(count)} posts didn't publish`;
      const where = subject.platform ? ` on ${platformLabel(subject.platform)}` : "";
      return {
        title,
        text: subject.error
          ? `${quoted(subject.itemTitle)}${where}: ${subject.error}`
          : `${quoted(subject.itemTitle)}${where} failed.`,
        reason: `${plural(count, "post")} failed this week`,
      };
    }
    case "missed":
      return {
        title: `${plural(count, "post")} missed ${count === 1 ? "its" : "their"} time`,
        text: `${quoted(subject.itemTitle)} was never approved. Reschedule it or let it go.`,
        reason: `${plural(count, "post")} missed`,
      };
    case "reconnect": {
      const platform = subject.platform ? platformLabel(subject.platform) : "The platform";
      return {
        title: `Reconnect ${subject.channelName ?? "a channel"}`,
        text:
          task.severity === "critical"
            ? `${platform} refused the stored sign-in. Scheduled posts can't go out until it is reconnected.`
            : `${platform} refused the stored sign-in. Reconnect it before the next post.`,
        reason: "A channel to reconnect",
      };
    }
    case "runway": {
      if (task.variant === "low" && subject.at) {
        const until = formatUntil(subject.at, zone);
        return {
          title: `Schedule runs out ${until}`,
          text: `${plural(count, "post")} left to go out.`,
          reason: `Runs out ${until}`,
        };
      }
      if (task.variant === "slowing" || task.variant === "stalled") {
        return {
          title: `Nothing published for ${formatSilence(count)}`,
          text: "This workspace usually posts within hours of making a post.",
          reason: `Silent for ${formatSilence(count)}`,
        };
      }
      const ready = subject.approvedReady ?? 0;
      return {
        title: "Nothing is scheduled",
        text:
          ready > 0
            ? `${plural(ready, "approved item")} ${ready === 1 ? "is" : "are"} ready to schedule.`
            : subject.at
              ? `The last post went out ${formatRelative(subject.at, now)}.`
              : "Schedule a post to keep the page going.",
        reason: "Nothing scheduled",
      };
    }
    case "approvals":
      return {
        title: `Review ${plural(count, "item")}`,
        text: subject.at
          ? `${quoted(subject.itemTitle)} is due ${formatWhen(subject.at, zone, now)} and still needs approval.`
          : `${quoted(subject.itemTitle)} is waiting for a decision.`,
        reason: `${formatFullCount(count)} to review`,
      };
    case "production":
      return {
        title:
          count === 1
            ? "A production step failed"
            : `${formatFullCount(count)} production steps failed`,
        text: subject.stepKey
          ? `${quoted(subject.itemTitle)} stopped at ${PROGRESS_STEP_LABELS[subject.stepKey].toLowerCase()}.`
          : `${quoted(subject.itemTitle)} stopped.`,
        reason: count === 1 ? "A production step failed" : `${count} steps failed`,
      };
    case "ideas-low":
      return {
        title: count === 0 ? "No ideas left" : `Only ${plural(count, "idea")} left`,
        text: "Add ideas so the schedule doesn't run dry.",
        reason: count === 0 ? "No ideas left" : `Only ${plural(count, "idea")}`,
      };
    case "no-channel":
      return {
        title: "No channel yet",
        text: "Connect an account before anything can be scheduled.",
        reason: "No channel yet",
      };
    case "no-content":
      return {
        title: "Nothing made yet",
        text: "Add the first idea to start the pipeline.",
        reason: "Nothing made yet",
      };
  }
}

/** The local day (`YYYY-MM-DD`) of `iso` in `zone`, for a calendar link. */
function dayIn(iso: string | null, zone: string): string | undefined {
  if (!iso) return undefined;
  try {
    return toLocalDateTime(iso, zone).date;
  } catch {
    return undefined;
  }
}

/** A link to the page that resolves `task`. */
export function TaskLink({
  task,
  workspace,
  className,
  children,
  ...rest
}: {
  task: PortfolioTask;
  workspace: Workspace;
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
}) {
  const params = { workspace: workspace.slug };
  const props = { params, className, ...rest };
  switch (task.kind) {
    case "failed-posts":
      return (
        <Link
          to="/w/$workspace/calendar"
          search={{ date: dayIn(task.subject.at, workspace.timeZone) }}
          {...props}
        >
          {children}
        </Link>
      );
    case "runway":
      return (task.subject.approvedReady ?? 0) > 0 && task.variant === "empty" ? (
        <Link to="/w/$workspace/library" search={{ states: "approved" }} {...props}>
          {children}
        </Link>
      ) : (
        <Link
          to="/w/$workspace/calendar"
          search={{ date: dayIn(task.subject.at, workspace.timeZone) }}
          {...props}
        >
          {children}
        </Link>
      );
    case "missed":
      return (
        <Link to="/w/$workspace/review" search={{ tab: "missed" }} {...props}>
          {children}
        </Link>
      );
    case "approvals":
      return (
        <Link to="/w/$workspace/review" {...props}>
          {children}
        </Link>
      );
    case "reconnect":
    case "no-channel":
      return (
        <Link to="/w/$workspace/settings/channels" {...props}>
          {children}
        </Link>
      );
    case "production":
      return (
        <Link to="/w/$workspace/production" {...props}>
          {children}
        </Link>
      );
    case "ideas-low":
      return (
        <Link to="/w/$workspace/library" search={{ states: "idea" }} {...props}>
          {children}
        </Link>
      );
    case "no-content":
      return (
        <Link to="/w/$workspace/library" {...props}>
          {children}
        </Link>
      );
  }
}
