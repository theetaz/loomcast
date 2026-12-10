import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import type { OAuthProvider } from "../enums";

// The scheduler runs server-side tasks at a set time: planning cadence slots, starting production
// ahead of a slot, publishing a post and polling the platform until it is live, keeping channel
// credentials fresh and pulling post insights. Tasks are not jobs:
// they never reach the studio agent. `scheduledTaskRegistry` is their allow-list.

/**
 * Kinds of scheduled tasks. `scheduled_tasks.kind` is stored as text, so a new kind needs an entry
 * in `scheduledTaskRegistry` but no migration.
 */
export const SCHEDULED_TASK_KINDS = [
  "cadence.plan",
  "cadence.produce",
  "post.publish",
  "post.check_status",
  "assets.cleanup",
  "channel.refresh_token",
  "channel.verify",
  "insights.pull",
  "research.refresh",
  "research.thin_snapshots",
  "research.recompute",
  "research.metrics",
  "research.media",
  "research.ideas",
  "archive.run",
  "archive.restore",
  "archive.backups",
] as const;
export const ScheduledTaskKindSchema = z.enum(SCHEDULED_TASK_KINDS);
export type ScheduledTaskKind = (typeof SCHEDULED_TASK_KINDS)[number];

export interface ScheduledTaskDefinition {
  /** Validated when the task is enqueued and again before its handler runs. */
  readonly payload: z.ZodType;
  /** Total attempts, including the first. After the last failed attempt the task is `dead`. */
  readonly maxAttempts: number;
  /** Base of the retry backoff (`taskRetryDelayMs`). */
  readonly backoffBaseMs: number;
  /** How long a claim holds. The scheduler extends it every `leaseMs / 2` while the handler runs. */
  readonly leaseMs: number;
}

/** The longest retry delay, whatever the attempt. */
export const TASK_BACKOFF_MAX_MS = 60 * 60_000;

/** Retry delays vary by up to this share either way, so failed tasks do not retry in lockstep. */
export const TASK_BACKOFF_JITTER = 0.2;

/**
 * Plans cadence slots into items and planned posts over the planning horizon. Runs hourly for every
 * active series, or for one series right after its cadence or channels change.
 */
export const CadencePlanPayloadSchema = z.object({
  seriesId: IdSchema.optional(),
});
export type CadencePlanPayload = z.infer<typeof CadencePlanPayloadSchema>;

/** Starts production of a planned item, `leadTimeHours` before its slot. */
export const CadenceProducePayloadSchema = z.object({
  itemId: IdSchema,
});
export type CadenceProducePayload = z.infer<typeof CadenceProducePayloadSchema>;

/** Publishes one post at its time. */
export const PostPublishPayloadSchema = z.object({
  postId: IdSchema,
});
export type PostPublishPayload = z.infer<typeof PostPublishPayloadSchema>;

/**
 * Asks the platform whether a post it accepted has finished processing. `since` is when the
 * publish attempt started; polling gives up `POST_STATUS_TIMEOUT_MS` after it.
 */
export const PostCheckStatusPayloadSchema = z.object({
  postId: IdSchema,
  since: TimestampSchema,
});
export type PostCheckStatusPayload = z.infer<typeof PostCheckStatusPayloadSchema>;

/** Removes stale pending uploads and the objects of failed assets. */
export const AssetsCleanupPayloadSchema = z.object({});
export type AssetsCleanupPayload = z.infer<typeof AssetsCleanupPayloadSchema>;

/**
 * Refreshes channel credentials that expire within `TOKEN_REFRESH_LEAD_MS` of their provider, for
 * one channel or, when `channelId` is left out, for every connected channel (the daily sweep).
 */
export const ChannelRefreshTokenPayloadSchema = z.object({
  channelId: IdSchema.optional(),
});
export type ChannelRefreshTokenPayload = z.infer<typeof ChannelRefreshTokenPayloadSchema>;

/**
 * Asks the platform whether a channel's credentials still work, for one channel or, when
 * `channelId` is left out, for every connected channel (the daily sweep). Refused credentials set
 * the channel `needs_reauth`.
 */
export const ChannelVerifyPayloadSchema = z.object({
  channelId: IdSchema.optional(),
});
export type ChannelVerifyPayload = z.infer<typeof ChannelVerifyPayloadSchema>;

/**
 * Captures a live post's insights into a new metrics row. One task is enqueued per time of
 * `insightsSchedule(publishedAt)`.
 */
export const InsightsPullPayloadSchema = z.object({
  postId: IdSchema,
});
export type InsightsPullPayload = z.infer<typeof InsightsPullPayloadSchema>;

/**
 * The hourly research sweep: lists every active page whose `nextRefreshAt` is due, within the
 * workspace's daily caps, for one workspace or (without `workspaceId`) all of them.
 */
export const ResearchRefreshPayloadSchema = z.object({
  workspaceId: IdSchema.optional(),
});
export type ResearchRefreshPayload = z.infer<typeof ResearchRefreshPayloadSchema>;

/**
 * The weekly thinning: post snapshots are kept at every change for 30 days after posting, then one
 * a week, then one a month after a year; research tasks older than 90 days are deleted.
 */
export const ResearchThinSnapshotsPayloadSchema = z.object({});
export type ResearchThinSnapshotsPayload = z.infer<typeof ResearchThinSnapshotsPayloadSchema>;

/**
 * Recomputes a workspace's page medians, cadence, rates and relevance parts (`keywords`,
 * `formats`) after listings, intel or the niche changed. Debounced: one task per workspace with
 * the dedupe key `research.recompute:<workspaceId>`.
 */
export const ResearchRecomputePayloadSchema = z.object({
  workspaceId: IdSchema,
});
export type ResearchRecomputePayload = z.infer<typeof ResearchRecomputePayloadSchema>;

/**
 * The numbers refresh: lists the newest posts of active pages again, about every
 * `metricsRefreshMinutes` of the workspace (hourly by default), within its listings cap. Checks
 * every `RESEARCH_METRICS_TICK_MS`, for one workspace or (without `workspaceId`) all of them.
 */
export const ResearchMetricsPayloadSchema = z.object({
  workspaceId: IdSchema.optional(),
});
export type ResearchMetricsPayload = z.infer<typeof ResearchMetricsPayloadSchema>;

/**
 * Downloads pending post thumbnails and page pictures into storage, a few at a time and paced per
 * host: right after a listing for its page (`pageId`), and every `RESEARCH_MEDIA_TICK_MS` as the
 * backfill of older posts.
 */
export const ResearchMediaPayloadSchema = z.object({
  workspaceId: IdSchema.optional(),
  pageId: IdSchema.optional(),
});
export type ResearchMediaPayload = z.infer<typeof ResearchMediaPayloadSchema>;

/** How often the numbers refresh checks which pages are due. */
export const RESEARCH_METRICS_TICK_MS = 15 * 60_000;
/** How often the media backfill runs. */
export const RESEARCH_MEDIA_TICK_MS = 5 * 60_000;

/**
 * The daily ideas (Research > Ideas). Without `runId` it is the hourly sweep: every workspace with
 * tracked pages whose local hour reached its run hour and that has no run today gets one. With
 * `runId` it collects and ranks that run ("Run now").
 */
export const ResearchIdeasPayloadSchema = z.object({
  workspaceId: IdSchema.optional(),
  runId: IdSchema.optional(),
});
export type ResearchIdeasPayload = z.infer<typeof ResearchIdeasPayloadSchema>;

/**
 * Archiving old post videos to Google Drive. Without `runId` it is the hourly check: when
 * automatic archiving is on and the UTC run hour has come, it starts today's scheduled run. With
 * `runId` it carries out that run ("Run now", or kept media archived anyway).
 */
export const ArchiveRunPayloadSchema = z.object({
  runId: IdSchema.optional(),
});
export type ArchiveRunPayload = z.infer<typeof ArchiveRunPayloadSchema>;

/** Puts an archived asset (and every asset sharing its object) back on the server from Drive. */
export const ArchiveRestorePayloadSchema = z.object({
  assetId: IdSchema,
});
export type ArchiveRestorePayload = z.infer<typeof ArchiveRestorePayloadSchema>;

/**
 * Copies the encrypted database backups the backup service handed over to Google Drive, and
 * deletes copies past the retention. Hourly, and at once after "Copy now".
 */
export const ArchiveBackupsPayloadSchema = z.object({});
export type ArchiveBackupsPayload = z.infer<typeof ArchiveBackupsPayloadSchema>;

/** How often the weekly research thinning runs. */
export const WEEKLY_TASK_INTERVAL_MS = 7 * 24 * 60 * 60_000;
/** How long `research.recompute` waits after the last write of a workspace before it runs. */
export const RESEARCH_RECOMPUTE_DEBOUNCE_MS = 30_000;

/** How often the daily credential sweeps (`channel.refresh_token`, `channel.verify`) run. */
export const DAILY_TASK_INTERVAL_MS = 24 * 60 * 60_000;

/**
 * How long before its expiry a provider's credential is refreshed; null when it is not refreshed
 * (Meta Page credentials from a long-lived sign-in do not expire, and are only verified). Threads
 * credentials last 60 days and are refreshed by the daily sweep once fewer than 15 days remain; X
 * credentials last hours, so each X channel gets its own task 10 minutes before expiry.
 */
export const TOKEN_REFRESH_LEAD_MS = {
  meta: null,
  threads: 15 * 24 * 60 * 60_000,
  x: 10 * 60_000,
} as const satisfies Record<OAuthProvider, number | null>;

/** First delay between status polls of a processing post. */
export const POST_STATUS_POLL_INITIAL_MS = 15_000;
/** Polls back off to at most this delay. */
export const POST_STATUS_POLL_MAX_MS = 60_000;
/** A post still processing this long after its publish attempt started has failed. */
export const POST_STATUS_TIMEOUT_MS = 20 * 60_000;

/** How often the recurring planning and cleanup tasks run. */
export const RECURRING_TASK_INTERVAL_MS = 60 * 60_000;

/** The allow-list of scheduled tasks, with the payload, retry policy and lease of each kind. */
export const scheduledTaskRegistry = {
  "cadence.plan": {
    payload: CadencePlanPayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 60_000,
    leaseMs: 5 * 60_000,
  },
  "cadence.produce": {
    payload: CadenceProducePayloadSchema,
    maxAttempts: 5,
    backoffBaseMs: 2 * 60_000,
    leaseMs: 2 * 60_000,
  },
  "post.publish": {
    payload: PostPublishPayloadSchema,
    maxAttempts: 5,
    backoffBaseMs: 60_000,
    leaseMs: 5 * 60_000,
  },
  "post.check_status": {
    payload: PostCheckStatusPayloadSchema,
    maxAttempts: 5,
    backoffBaseMs: POST_STATUS_POLL_INITIAL_MS,
    leaseMs: 60_000,
  },
  "assets.cleanup": {
    payload: AssetsCleanupPayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 5 * 60_000,
    leaseMs: 10 * 60_000,
  },
  "channel.refresh_token": {
    payload: ChannelRefreshTokenPayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 2 * 60_000,
    leaseMs: 5 * 60_000,
  },
  "channel.verify": {
    payload: ChannelVerifyPayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 5 * 60_000,
    leaseMs: 5 * 60_000,
  },
  "insights.pull": {
    payload: InsightsPullPayloadSchema,
    maxAttempts: 4,
    backoffBaseMs: 5 * 60_000,
    leaseMs: 2 * 60_000,
  },
  "research.refresh": {
    payload: ResearchRefreshPayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 60_000,
    leaseMs: 5 * 60_000,
  },
  "research.thin_snapshots": {
    payload: ResearchThinSnapshotsPayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 5 * 60_000,
    leaseMs: 10 * 60_000,
  },
  "research.recompute": {
    payload: ResearchRecomputePayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 30_000,
    leaseMs: 5 * 60_000,
  },
  "research.metrics": {
    payload: ResearchMetricsPayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 60_000,
    leaseMs: 5 * 60_000,
  },
  "research.media": {
    payload: ResearchMediaPayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 60_000,
    leaseMs: 10 * 60_000,
  },
  "research.ideas": {
    payload: ResearchIdeasPayloadSchema,
    maxAttempts: 2,
    backoffBaseMs: 5 * 60_000,
    leaseMs: 5 * 60_000,
  },
  "archive.run": {
    payload: ArchiveRunPayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 10 * 60_000,
    leaseMs: 10 * 60_000,
  },
  "archive.restore": {
    payload: ArchiveRestorePayloadSchema,
    maxAttempts: 3,
    backoffBaseMs: 2 * 60_000,
    leaseMs: 10 * 60_000,
  },
  "archive.backups": {
    payload: ArchiveBackupsPayloadSchema,
    maxAttempts: 2,
    backoffBaseMs: 10 * 60_000,
    leaseMs: 10 * 60_000,
  },
} as const satisfies Record<ScheduledTaskKind, ScheduledTaskDefinition>;

export type ScheduledTaskRegistry = typeof scheduledTaskRegistry;
export type ScheduledTaskPayload<K extends ScheduledTaskKind> = z.output<
  ScheduledTaskRegistry[K]["payload"]
>;

const typedTaskRegistry: {
  readonly [K in ScheduledTaskKind]: { readonly payload: z.ZodType<ScheduledTaskPayload<K>> };
} = scheduledTaskRegistry;

export function isScheduledTaskKind(value: string): value is ScheduledTaskKind {
  return (SCHEDULED_TASK_KINDS as readonly string[]).includes(value);
}

export function getScheduledTaskDefinition(kind: ScheduledTaskKind): ScheduledTaskDefinition {
  return scheduledTaskRegistry[kind];
}

/** Validates a payload against the registry schema of `kind`. */
export function parseScheduledTaskPayload<K extends ScheduledTaskKind>(
  kind: K,
  payload: unknown,
): z.ZodSafeParseResult<ScheduledTaskPayload<K>> {
  return typedTaskRegistry[kind].payload.safeParse(payload);
}

/**
 * The delay before retrying a task whose run number `attempt` (1 for the first run) just failed:
 * `min(backoffBaseMs · 2^(attempt − 1), 1 h)`, varied by ±20%. `random` returns a value in [0, 1);
 * pass a fixed one in tests.
 */
export function taskRetryDelayMs(
  backoffBaseMs: number,
  attempt: number,
  random: () => number = Math.random,
): number {
  const exponent = Math.max(0, Math.floor(attempt) - 1);
  const base = Math.min(backoffBaseMs * 2 ** Math.min(exponent, 30), TASK_BACKOFF_MAX_MS);
  const factor = 1 + TASK_BACKOFF_JITTER * (2 * random() - 1);
  return Math.round(base * factor);
}
