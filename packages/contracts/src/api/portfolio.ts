import { z } from "zod";
import { TimestampSchema } from "../common";
import { PlatformSchema } from "../enums";
import { ProgressStepKeySchema } from "../pipeline/progress";
import { WorkspaceSchema } from "./workspaces";

// The portfolio: every workspace side by side, for the "All workspaces" page. One request returns
// what each workspace has published, how far ahead it is scheduled, its pipeline, its health and
// the tasks that need a person. Health and tasks are worked out on the server from the thresholds
// below; the web app writes the sentences.

/** The longest range one `portfolio.get` request may cover. */
export const MAX_PORTFOLIO_RANGE_DAYS = 92;
const MAX_PORTFOLIO_RANGE_MS = MAX_PORTFOLIO_RANGE_DAYS * 24 * 60 * 60_000;

/** A range up to this long is bucketed by day; a longer one by week (Monday first, UTC). */
export const PORTFOLIO_DAILY_MAX_DAYS = 31;

/** Every threshold the health rules use. */
export const PORTFOLIO_HEALTH = {
  /** A workspace is posting when it published a live post within this many days. */
  postingDays: 30,
  /** Scheduled this many days ahead or fewer is low. */
  runwayLowDays: 2,
  /** Failed posts count for this many days. */
  failedDays: 7,
  /** This many failed posts in the window is critical… */
  failedMany: 3,
  /** …and so is a smaller number that is at least this share of the window's attempts. */
  failedShare: 0.2,
  /**
   * A workspace posts "just in time" (its posts are made shortly before they go out, so an empty
   * queue is normal) when at least `justInTimePosts` live posts went out in the last
   * `justInTimeDays` days with a median of under `justInTimeLeadHours` between a post's creation
   * and its time.
   */
  justInTimePosts: 10,
  justInTimeDays: 14,
  justInTimeLeadHours: 6,
  /** A just-in-time workspace with nothing published for this many hours is slowing… */
  slowingHours: 24,
  /** …and for this many, stalled. */
  stalledHours: 48,
  /** Fewer ideas than this in a planned workspace is low. */
  ideasLow: 5,
} as const;

export const PortfolioQuerySchema = z
  .object({ from: TimestampSchema, to: TimestampSchema })
  .superRefine((range, ctx) => {
    const span = Date.parse(range.to) - Date.parse(range.from);
    if (!(span > 0)) {
      ctx.addIssue({ code: "custom", message: "The range must end after it starts", path: ["to"] });
    } else if (span > MAX_PORTFOLIO_RANGE_MS) {
      ctx.addIssue({
        code: "custom",
        message: `The range must not exceed ${MAX_PORTFOLIO_RANGE_DAYS} days`,
        path: ["to"],
      });
    }
  });
export type PortfolioQuery = z.infer<typeof PortfolioQuerySchema>;

export const PORTFOLIO_HEALTH_STATES = [
  "at_risk",
  "attention",
  "on_track",
  "not_set_up",
  "archived",
] as const;
export const PortfolioHealthStateSchema = z.enum(PORTFOLIO_HEALTH_STATES);
export type PortfolioHealthState = (typeof PORTFOLIO_HEALTH_STATES)[number];

export const TASK_SEVERITIES = ["critical", "warning", "info"] as const;
export const TaskSeveritySchema = z.enum(TASK_SEVERITIES);
export type TaskSeverity = (typeof TASK_SEVERITIES)[number];

/** The kinds of task, in the order a workspace's tasks are listed within one severity. */
export const PORTFOLIO_TASK_KINDS = [
  "failed-posts",
  "missed",
  "reconnect",
  "runway",
  "approvals",
  "production",
  "ideas-low",
  "no-channel",
  "no-content",
] as const;
export const PortfolioTaskKindSchema = z.enum(PORTFOLIO_TASK_KINDS);
export type PortfolioTaskKind = (typeof PORTFOLIO_TASK_KINDS)[number];

/** Which runway rule fired: nothing queued, little queued, or (just in time) nothing published. */
export const RunwayTaskVariantSchema = z.enum(["empty", "low", "slowing", "stalled"]);
export type RunwayTaskVariant = z.infer<typeof RunwayTaskVariantSchema>;

/** One thing a person should do in a workspace. The server sends the facts, never sentences. */
export const PortfolioTaskSchema = z.object({
  /** Stable: `<workspaceId>:<kind>`, plus `:<channelId>` for a reconnect. */
  id: z.string(),
  kind: PortfolioTaskKindSchema,
  severity: TaskSeveritySchema,
  /** Posts, items, channels or ideas, by kind; hours since the last post for slowing and stalled. */
  count: z.number().int().nonnegative(),
  variant: RunwayTaskVariantSchema.nullable(),
  /** What the sentence names: the first item, channel or step concerned. Titles are data. */
  subject: z.object({
    itemTitle: z.string().nullable(),
    platform: PlatformSchema.nullable(),
    channelName: z.string().nullable(),
    error: z.string().nullable(),
    stepKey: ProgressStepKeySchema.nullable(),
    /** The day or time it refers to: when the schedule ends, the first failure, the last post. */
    at: TimestampSchema.nullable(),
    /** For an empty runway: items already approved and ready to schedule. */
    approvedReady: z.number().int().nonnegative().nullable(),
  }),
});
export type PortfolioTask = z.infer<typeof PortfolioTaskSchema>;

export const PortfolioWorkspaceSchema = z.object({
  workspace: WorkspaceSchema,
  channels: z.object({
    total: z.number().int().nonnegative(),
    needsReauth: z.number().int().nonnegative(),
    platforms: z.array(PlatformSchema),
  }),
  /** Live posts (published, not dry-run); one per channel per item. */
  published: z.object({
    allTime: z.number().int().nonnegative(),
    /** Distinct items behind `allTime`. */
    items: z.number().int().nonnegative(),
    inRange: z.number().int().nonnegative(),
    /** The same, in the equal-length period before `from`. */
    previous: z.number().int().nonnegative(),
    lastAt: TimestampSchema.nullable(),
  }),
  /** Views of the posts published in the period, from each post's latest capture. */
  views: z.object({
    /** Null when no post of the period has been measured yet. */
    inRange: z.number().int().nonnegative().nullable(),
    previous: z.number().int().nonnegative().nullable(),
    measuredPosts: z.number().int().nonnegative(),
  }),
  /** Aligned to the portfolio's `buckets`, by the day each post went live. */
  series: z.object({
    views: z.array(z.number().int().nonnegative()),
    posts: z.array(z.number().int().nonnegative()),
  }),
  runway: z.object({
    mode: z.enum(["planned", "just_in_time"]),
    /** Planned and queued posts still to go out. */
    openPosts: z.number().int().nonnegative(),
    openItems: z.number().int().nonnegative(),
    nextPostAt: TimestampSchema.nullable(),
    /** The last open post: the workspace is scheduled until then. */
    scheduledUntil: TimestampSchema.nullable(),
    /** Calendar days from today to `scheduledUntil`, in the workspace's time zone. */
    days: z.number().int().nonnegative().nullable(),
    postsLast7d: z.number().int().nonnegative(),
  }),
  /** Items by pipeline state, now. */
  pipeline: z.object({
    ideas: z.number().int().nonnegative(),
    inProduction: z.number().int().nonnegative(),
    review: z.number().int().nonnegative(),
    approved: z.number().int().nonnegative(),
    scheduled: z.number().int().nonnegative(),
  }),
  health: PortfolioHealthStateSchema,
  /** Most severe first. The reasons behind `health`. Empty for an archived workspace. */
  tasks: z.array(PortfolioTaskSchema),
});
export type PortfolioWorkspace = z.infer<typeof PortfolioWorkspaceSchema>;

export const PortfolioTotalsSchema = z.object({
  active: z.number().int().nonnegative(),
  archived: z.number().int().nonnegative(),
  posting: z.number().int().nonnegative(),
  health: z.record(PortfolioHealthStateSchema, z.number().int().nonnegative()),
  views: z.number().int().nonnegative().nullable(),
  posts: z.number().int().nonnegative(),
  postsAllTime: z.number().int().nonnegative(),
  previous: z.object({
    views: z.number().int().nonnegative().nullable(),
    posts: z.number().int().nonnegative(),
  }),
  openPosts: z.number().int().nonnegative(),
  nextPostAt: TimestampSchema.nullable(),
  ideas: z.number().int().nonnegative(),
  review: z.number().int().nonnegative(),
  tasks: z.number().int().nonnegative(),
});
export type PortfolioTotals = z.infer<typeof PortfolioTotalsSchema>;

export const PortfolioSchema = z.object({
  /** The "now" every now-relative figure uses. */
  generatedAt: TimestampSchema,
  from: TimestampSchema,
  to: TimestampSchema,
  granularity: z.enum(["day", "week"]),
  /** The first day (`YYYY-MM-DD`, UTC) of each bucket, oldest first. */
  buckets: z.array(z.iso.date()),
  /** Active workspaces only. */
  totals: PortfolioTotalsSchema,
  /** Every workspace, archived ones included. */
  workspaces: z.array(PortfolioWorkspaceSchema),
});
export type Portfolio = z.infer<typeof PortfolioSchema>;

/** A task's id: `<workspaceId>:<kind>`, plus a channel id for a reconnect. */
export function portfolioTaskId(workspaceId: string, ...parts: string[]): string {
  return [workspaceId, ...parts].join(":");
}
