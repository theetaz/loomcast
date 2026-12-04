import {
  type ApiError,
  bucketsOf,
  calendarDaysBetween,
  PORTFOLIO_HEALTH,
  PORTFOLIO_HEALTH_STATES,
  type Portfolio,
  type PortfolioHealthState,
  PortfolioQuerySchema,
  type PortfolioWorkspace,
  progressStage,
  routes,
  type WorkspaceFacts,
  workspaceHealth,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { MockDb } from "./db";

// The portfolio from the mock database, judged by the contracts' `workspaceHealth`, the rules the
// real API uses. Live posts and their captures come from `livePosts`; the queue, failures and the
// pipeline from the posts and items.

const DAY = 24 * 60 * 60_000;
const IN_PRODUCTION = new Set(["script", "storyboard", "voice", "render"]);

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

function apiError(status: number, code: string, message: string) {
  return HttpResponse.json<ApiError>({ error: { code, message } }, { status });
}

const median = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? null)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

export function mockPortfolio(
  db: MockDb,
  query: { from: string; to: string },
  now = new Date(),
): Portfolio {
  const from = new Date(query.from);
  const to = new Date(query.to);
  const previousFrom = from.getTime() - (to.getTime() - from.getTime());
  const time = now.getTime();
  const { granularity, buckets, bucketOf } = bucketsOf(from, to);

  const entries: PortfolioWorkspace[] = db.workspaces.map((workspace) => {
    const id = workspace.id;
    const live = db.livePosts.filter((entry) => entry.post.workspaceId === id);
    const posts = db.posts.filter((post) => post.workspaceId === id);
    const items = db.contentItems.filter((item) => item.workspaceId === id && !item.archivedAt);
    const channels = db.channels.filter(
      (channel) => channel.workspaceId === id && channel.status !== "disabled",
    );

    const series = { views: buckets.map(() => 0), posts: buckets.map(() => 0) };
    const views = { inRange: 0, previous: 0, measured: 0, measuredPrevious: 0 };
    let inRange = 0;
    let previous = 0;
    let lastAt: string | null = null;
    for (const entry of live) {
      const at = Date.parse(entry.post.publishedAt);
      if (lastAt === null || entry.post.publishedAt > lastAt) lastAt = entry.post.publishedAt;
      const count = entry.history.at(-1)?.views ?? null;
      if (at >= previousFrom && at < from.getTime()) {
        previous += 1;
        if (count !== null) {
          views.previous += count;
          views.measuredPrevious += 1;
        }
      } else if (at >= from.getTime() && at < to.getTime()) {
        inRange += 1;
        const index = bucketOf(at);
        series.posts[index] = (series.posts[index] ?? 0) + 1;
        series.views[index] = (series.views[index] ?? 0) + (count ?? 0);
        if (count !== null) {
          views.inRange += count;
          views.measured += 1;
        }
      }
    }

    const pipeline = { ideas: 0, inProduction: 0, review: 0, approved: 0, scheduled: 0 };
    for (const item of items) {
      if (item.state === "idea") pipeline.ideas += 1;
      else if (IN_PRODUCTION.has(item.state)) pipeline.inProduction += 1;
      else if (item.state === "review") pipeline.review += 1;
      else if (item.state === "approved") pipeline.approved += 1;
      else if (item.state === "scheduled") pipeline.scheduled += 1;
    }

    const open = posts
      .filter(
        (post) =>
          (post.status === "planned" || post.status === "queued") &&
          Date.parse(post.scheduledAt) > time,
      )
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    const until = open.at(-1)?.scheduledAt ?? null;
    const runwayDays =
      until === null ? null : calendarDaysBetween(now, new Date(until), workspace.timeZone);
    const failed = posts
      .filter(
        (post) =>
          post.status === "failed" &&
          Date.parse(post.scheduledAt) >= time - PORTFOLIO_HEALTH.failedDays * DAY,
      )
      .sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));
    const missed = posts.filter((post) => post.status === "missed");
    const review = items.filter((item) => item.state === "review");
    const leads = posts
      .filter(
        (post) =>
          post.status === "published" &&
          !post.dryRun &&
          post.publishedAt !== null &&
          Date.parse(post.publishedAt) >= time - PORTFOLIO_HEALTH.justInTimeDays * DAY,
      )
      .map((post) => (Date.parse(post.scheduledAt) - Date.parse(post.createdAt)) / (60 * 60_000));
    const failedProgress = (db.progress ?? []).filter(
      (entry) => entry.workspaceId === id && progressStage(entry.steps).health === "failed",
    );
    const firstProgress = failedProgress[0];
    const failedStep = firstProgress?.steps.find((step) => step.status === "failed")?.key;
    const reauth = channels
      .filter((channel) => channel.status === "needs_reauth")
      .map((channel) => ({
        id: channel.id,
        name: channel.displayName,
        platform: channel.platform,
        blocking: open.some((post) => post.channelId === channel.id),
      }));
    const firstFailed = failed[0];
    const firstMissed = missed[0];
    const firstReview = review[0];

    const facts: WorkspaceFacts = {
      workspaceId: id,
      archived: workspace.status === "archived",
      now,
      channels: { total: channels.length, reauth },
      published: {
        allTime: live.length,
        lastAt: lastAt === null ? null : new Date(lastAt),
        inPostingWindow: live.filter(
          (entry) =>
            Date.parse(entry.post.publishedAt) >= time - PORTFOLIO_HEALTH.postingDays * DAY,
        ).length,
        last7d: live.filter((entry) => Date.parse(entry.post.publishedAt) >= time - 7 * DAY).length,
      },
      lead: { posts: leads.length, medianHours: median(leads) },
      open: { posts: open.length, until: until === null ? null : new Date(until) },
      runwayDays,
      pipeline: {
        open:
          pipeline.ideas +
          pipeline.inProduction +
          pipeline.review +
          pipeline.approved +
          pipeline.scheduled,
        ideas: pipeline.ideas,
        approved: pipeline.approved,
        review: pipeline.review,
      },
      failed: {
        count: failed.length,
        first: firstFailed
          ? {
              title: firstFailed.item.title,
              at: new Date(firstFailed.scheduledAt),
              platform: firstFailed.platform,
              error: firstFailed.lastError?.message ?? null,
            }
          : null,
      },
      missed: {
        count: missed.length,
        first: firstMissed
          ? { title: firstMissed.item.title, at: new Date(firstMissed.scheduledAt) }
          : null,
      },
      review: {
        first: firstReview
          ? {
              title: firstReview.title,
              at: firstReview.targetAt ? new Date(firstReview.targetAt) : null,
            }
          : null,
      },
      failedSteps: {
        count: failedProgress.length,
        first:
          firstProgress && failedStep
            ? { title: firstProgress.title, at: null, stepKey: failedStep }
            : null,
      },
    };
    const { mode, health, tasks } = workspaceHealth(facts);

    return {
      workspace,
      channels: {
        total: channels.length,
        needsReauth: reauth.length,
        platforms: [...new Set(channels.map((channel) => channel.platform))],
      },
      published: {
        allTime: live.length,
        items: new Set(live.map((entry) => entry.post.itemId)).size,
        inRange,
        previous,
        lastAt,
      },
      views: {
        inRange: views.measured > 0 ? views.inRange : null,
        previous: views.measuredPrevious > 0 ? views.previous : null,
        measuredPosts: views.measured,
      },
      series,
      runway: {
        mode,
        openPosts: open.length,
        openItems: new Set(open.map((post) => post.itemId)).size,
        nextPostAt: open[0]?.scheduledAt ?? null,
        scheduledUntil: until,
        days: runwayDays,
        postsLast7d: facts.published.last7d,
      },
      pipeline,
      health,
      tasks,
    };
  });

  const active = entries.filter((entry) => entry.workspace.status === "active");
  const sum = (pick: (entry: PortfolioWorkspace) => number) =>
    active.reduce((total, entry) => total + pick(entry), 0);
  const measured = (pick: (entry: PortfolioWorkspace) => number | null) => {
    const values = active.map(pick).filter((value): value is number => value !== null);
    return values.length === 0 ? null : values.reduce((total, value) => total + value, 0);
  };

  return {
    generatedAt: now.toISOString(),
    from: from.toISOString(),
    to: to.toISOString(),
    granularity,
    buckets,
    totals: {
      active: active.length,
      archived: entries.length - active.length,
      posting: active.filter(
        (entry) =>
          entry.published.lastAt !== null &&
          time - Date.parse(entry.published.lastAt) <= PORTFOLIO_HEALTH.postingDays * DAY,
      ).length,
      health: Object.fromEntries(
        PORTFOLIO_HEALTH_STATES.map((state) => [
          state,
          entries.filter((entry) => entry.health === state).length,
        ]),
      ) as Record<PortfolioHealthState, number>,
      views: measured((entry) => entry.views.inRange),
      posts: sum((entry) => entry.published.inRange),
      postsAllTime: sum((entry) => entry.published.allTime),
      previous: {
        views: measured((entry) => entry.views.previous),
        posts: sum((entry) => entry.published.previous),
      },
      openPosts: sum((entry) => entry.runway.openPosts),
      nextPostAt:
        active
          .map((entry) => entry.runway.nextPostAt)
          .filter((value): value is string => value !== null)
          .sort()[0] ?? null,
      ideas: sum((entry) => entry.pipeline.ideas),
      review: sum((entry) => entry.pipeline.review),
      tasks: sum((entry) => entry.tasks.length),
    },
    workspaces: entries,
  };
}

export function createPortfolioHandlers(db: MockDb) {
  return [
    http.get(path("portfolio.get"), ({ request }) => {
      if (!db.signedIn) return apiError(401, "unauthorized", "Sign in to continue.");
      const url = new URL(request.url);
      const query = PortfolioQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!query.success) return apiError(400, "validation_failed", "The range is not valid.");
      return HttpResponse.json(mockPortfolio(db, query.data));
    }),
  ];
}
