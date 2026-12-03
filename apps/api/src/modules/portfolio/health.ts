import {
  type Platform,
  PORTFOLIO_HEALTH,
  PORTFOLIO_TASK_KINDS,
  type PortfolioHealthState,
  type PortfolioTask,
  type PortfolioTaskKind,
  type ProgressStepKey,
  portfolioTaskId,
  type RunwayTaskVariant,
  TASK_SEVERITIES,
  type TaskSeverity,
} from "@loomcast/contracts";

// A workspace's health and tasks, from facts the service has already counted. Pure, so every rule
// and threshold is tested without a database.

const HOUR = 60 * 60_000;

/** The first item behind a count, for the sentence that names it. */
export interface FirstItem {
  title: string;
  at: Date | null;
}

export interface WorkspaceFacts {
  workspaceId: string;
  archived: boolean;
  now: Date;
  channels: {
    total: number;
    /** Channels to sign in again; `blocking` when an open post waits on one. */
    reauth: { id: string; name: string; platform: Platform; blocking: boolean }[];
  };
  published: { allTime: number; lastAt: Date | null; inPostingWindow: number; last7d: number };
  /** Live posts of the just-in-time window and the median hours from creation to their time. */
  lead: { posts: number; medianHours: number | null };
  open: { posts: number; until: Date | null };
  /** Calendar days from today to `open.until` in the workspace's zone. */
  runwayDays: number | null;
  pipeline: { open: number; ideas: number; approved: number; review: number };
  failed: {
    count: number;
    first: (FirstItem & { platform: Platform; error: string | null }) | null;
  };
  missed: { count: number; first: FirstItem | null };
  review: { first: FirstItem | null };
  failedSteps: { count: number; first: (FirstItem & { stepKey: ProgressStepKey }) | null };
}

export interface WorkspaceHealth {
  mode: "planned" | "just_in_time";
  health: PortfolioHealthState;
  tasks: PortfolioTask[];
}

/** Whether the workspace's posts are made shortly before they go out. */
export function postsJustInTime(lead: WorkspaceFacts["lead"]): boolean {
  return (
    lead.posts >= PORTFOLIO_HEALTH.justInTimePosts &&
    lead.medianHours !== null &&
    lead.medianHours < PORTFOLIO_HEALTH.justInTimeLeadHours
  );
}

type Subject = PortfolioTask["subject"];

const NO_SUBJECT: Subject = {
  itemTitle: null,
  platform: null,
  channelName: null,
  error: null,
  stepKey: null,
  at: null,
  approvedReady: null,
};

function task(
  workspaceId: string,
  kind: PortfolioTaskKind,
  severity: TaskSeverity,
  count: number,
  subject: Partial<Subject> = {},
  options: { variant?: RunwayTaskVariant; idPart?: string } = {},
): PortfolioTask {
  return {
    id: portfolioTaskId(workspaceId, kind, ...(options.idPart ? [options.idPart] : [])),
    kind,
    severity,
    count,
    variant: options.variant ?? null,
    subject: { ...NO_SUBJECT, ...subject },
  };
}

const iso = (date: Date | null) => (date === null ? null : date.toISOString());

/** Most severe first, then in the order of `PORTFOLIO_TASK_KINDS`. */
export function byPriority(a: PortfolioTask, b: PortfolioTask): number {
  return (
    TASK_SEVERITIES.indexOf(a.severity) - TASK_SEVERITIES.indexOf(b.severity) ||
    PORTFOLIO_TASK_KINDS.indexOf(a.kind) - PORTFOLIO_TASK_KINDS.indexOf(b.kind)
  );
}

/**
 * The rules, in order: archived; not set up (no channel, or nothing ever made or posted); then at
 * risk when any task is critical, needs attention when any is a warning, else on track.
 */
export function workspaceHealth(facts: WorkspaceFacts): WorkspaceHealth {
  const id = facts.workspaceId;
  const mode = postsJustInTime(facts.lead) ? "just_in_time" : "planned";
  if (facts.archived) return { mode, health: "archived", tasks: [] };

  if (facts.channels.total === 0) {
    return { mode, health: "not_set_up", tasks: [task(id, "no-channel", "info", 0)] };
  }
  if (facts.published.allTime === 0 && facts.pipeline.open === 0 && facts.open.posts === 0) {
    return { mode, health: "not_set_up", tasks: [task(id, "no-content", "info", 0)] };
  }

  const tasks: PortfolioTask[] = [];
  const posting = facts.published.inPostingWindow > 0;

  // Failed posts of the window: critical when many, or a large share of what was tried.
  if (facts.failed.count > 0) {
    const attempts = facts.published.last7d + facts.failed.count;
    const many =
      facts.failed.count >= PORTFOLIO_HEALTH.failedMany ||
      facts.failed.count / attempts >= PORTFOLIO_HEALTH.failedShare;
    const first = facts.failed.first;
    tasks.push(
      task(id, "failed-posts", many ? "critical" : "warning", facts.failed.count, {
        itemTitle: first?.title ?? null,
        platform: first?.platform ?? null,
        error: first?.error ?? null,
        at: iso(first?.at ?? null),
      }),
    );
  }

  if (facts.missed.count > 0) {
    tasks.push(
      task(id, "missed", "critical", facts.missed.count, {
        itemTitle: facts.missed.first?.title ?? null,
        at: iso(facts.missed.first?.at ?? null),
      }),
    );
  }

  for (const channel of facts.channels.reauth) {
    tasks.push(
      task(
        id,
        "reconnect",
        channel.blocking ? "critical" : "warning",
        1,
        { channelName: channel.name, platform: channel.platform },
        { idPart: channel.id },
      ),
    );
  }

  // Runway. A planned workspace needs posts queued ahead; a just-in-time one needs to keep posting.
  if (mode === "planned" && posting) {
    if (facts.open.posts === 0) {
      tasks.push(
        task(
          id,
          "runway",
          "critical",
          0,
          { at: iso(facts.published.lastAt), approvedReady: facts.pipeline.approved },
          { variant: "empty" },
        ),
      );
    } else if (facts.runwayDays !== null && facts.runwayDays <= PORTFOLIO_HEALTH.runwayLowDays) {
      tasks.push(
        task(
          id,
          "runway",
          "warning",
          facts.open.posts,
          { at: iso(facts.open.until) },
          { variant: "low" },
        ),
      );
    }
  }
  if (mode === "just_in_time" && facts.published.lastAt !== null) {
    const hours = Math.floor((facts.now.getTime() - facts.published.lastAt.getTime()) / HOUR);
    if (hours >= PORTFOLIO_HEALTH.stalledHours) {
      tasks.push(
        task(
          id,
          "runway",
          "critical",
          hours,
          { at: iso(facts.published.lastAt) },
          { variant: "stalled" },
        ),
      );
    } else if (hours >= PORTFOLIO_HEALTH.slowingHours) {
      tasks.push(
        task(
          id,
          "runway",
          "warning",
          hours,
          { at: iso(facts.published.lastAt) },
          { variant: "slowing" },
        ),
      );
    }
  }

  if (facts.pipeline.review > 0) {
    tasks.push(
      task(id, "approvals", "warning", facts.pipeline.review, {
        itemTitle: facts.review.first?.title ?? null,
        at: iso(facts.review.first?.at ?? null),
      }),
    );
  }

  if (facts.failedSteps.count > 0) {
    tasks.push(
      task(id, "production", "warning", facts.failedSteps.count, {
        itemTitle: facts.failedSteps.first?.title ?? null,
        stepKey: facts.failedSteps.first?.stepKey ?? null,
      }),
    );
  }

  if (mode === "planned" && posting && facts.pipeline.ideas < PORTFOLIO_HEALTH.ideasLow) {
    tasks.push(task(id, "ideas-low", "warning", facts.pipeline.ideas));
  }

  tasks.sort(byPriority);
  const health: PortfolioHealthState = tasks.some((entry) => entry.severity === "critical")
    ? "at_risk"
    : tasks.some((entry) => entry.severity === "warning")
      ? "attention"
      : "on_track";
  return { mode, health, tasks };
}
