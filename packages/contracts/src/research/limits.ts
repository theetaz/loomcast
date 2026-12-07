import { z } from "zod";

// Budgets, caps and pacing of research work (spec 6d, 7c, 10a). The server enforces them; the web
// app shows them ("Extractions today 38 of 150", "Frames 0.7 of 2 GB").

const KiB = 1024;
const GiB = 1024 * 1024 * 1024;

/**
 * A workspace's defaults: listings and extractions a day (editable in Research settings within
 * `RESEARCH_BUDGET_MAX`), the bytes of stored frames (covers and sprites), and pages per
 * workspace. A task over a daily cap waits until the next local midnight with the wait reason
 * `backoff`; over the frames budget new sprites are refused and covers are still kept.
 */
export const RESEARCH_BUDGETS = {
  listingsPerDay: 60,
  extractionsPerDay: 150,
  framesBytes: 2 * GiB,
  pagesPerWorkspace: 100,
} as const;

/** Highest daily caps Research settings accept. */
export const RESEARCH_BUDGET_MAX = { listingsPerDay: 200, extractionsPerDay: 500 } as const;

/** The limits a workspace runs under, as `RESEARCH_BUDGETS` with its own daily caps. */
export const ResearchLimitsSchema = z.object({
  listingsPerDay: z.number().int().min(1).max(RESEARCH_BUDGET_MAX.listingsPerDay),
  extractionsPerDay: z.number().int().min(1).max(RESEARCH_BUDGET_MAX.extractionsPerDay),
  framesBytes: z.number().int().min(0),
  pagesPerWorkspace: z.number().int().min(1),
});
export type ResearchLimits = z.infer<typeof ResearchLimitsSchema>;

/**
 * The numbers refresh (`research.metrics`): the recent posts of every active page are read again
 * about every `refreshMinutes` (60 by default; 0 turns it off), for posts of the last `windowDays`
 * days. Each refresh is one listing of the page's newest posts, so it counts against today's
 * listings cap and only ever takes `METRICS_SHARE` of it, leaving the rest for scheduled and asked-
 * for listings.
 */
export const RESEARCH_METRICS_DEFAULTS = { refreshMinutes: 60, windowDays: 30 } as const;
export const RESEARCH_METRICS_LIMITS = {
  minMinutes: 15,
  maxMinutes: 24 * 60,
  maxWindowDays: 90,
  /** Share of the daily listings cap the numbers refresh may use. */
  share: 0.8,
  /** Posts a numbers refresh lists. */
  scanPosts: 30,
} as const;

const metricsMinutes = z
  .number()
  .int()
  .refine(
    (value) =>
      value === 0 ||
      (value >= RESEARCH_METRICS_LIMITS.minMinutes && value <= RESEARCH_METRICS_LIMITS.maxMinutes),
    { message: "Use 0 (off) or 15 to 1440 minutes" },
  );
const metricsWindowDays = z.number().int().min(1).max(RESEARCH_METRICS_LIMITS.maxWindowDays);

export const ResearchMetricsSettingsSchema = z.object({
  /** 0 when the numbers refresh is off. */
  refreshMinutes: metricsMinutes,
  windowDays: metricsWindowDays,
});
export type ResearchMetricsSettings = z.infer<typeof ResearchMetricsSettingsSchema>;

/**
 * Thumbnails and profile pictures in our storage (asset kind `research_media`), for the backfill
 * progress: posts whose thumbnail is stored, still to fetch, and given up on (failed or no address
 * known), and pages with a stored picture.
 */
export const ResearchMediaUsageSchema = z.object({
  thumbnailsStored: z.number().int().min(0),
  thumbnailsPending: z.number().int().min(0),
  thumbnailsMissing: z.number().int().min(0),
  avatarsStored: z.number().int().min(0),
  bytes: z.number().int().min(0),
});
export type ResearchMediaUsage = z.infer<typeof ResearchMediaUsageSchema>;

/** What a workspace used today (its local day) and in total, against its limits. */
export const ResearchUsageSchema = z.object({
  listingsToday: z.number().int().min(0),
  extractionsToday: z.number().int().min(0),
  framesBytes: z.number().int().min(0),
  pages: z.number().int().min(0),
  limits: ResearchLimitsSchema,
  /** When the daily counts start again: the workspace's next local midnight. */
  resetsAt: z.iso.datetime({ offset: true }),
  metrics: ResearchMetricsSettingsSchema,
  media: ResearchMediaUsageSchema,
});
export type ResearchUsage = z.infer<typeof ResearchUsageSchema>;

/**
 * `research.settings`: the two daily caps, within `RESEARCH_BUDGET_MAX`, and the numbers refresh
 * (`metricsRefreshMinutes`, 0 or 15 to 1440; `metricsWindowDays`, 1 to 90).
 */
export const UpdateResearchSettingsRequestSchema = z
  .object({
    listingsPerDay: z.number().int().min(1).max(RESEARCH_BUDGET_MAX.listingsPerDay).optional(),
    extractionsPerDay: z
      .number()
      .int()
      .min(1)
      .max(RESEARCH_BUDGET_MAX.extractionsPerDay)
      .optional(),
    metricsRefreshMinutes: metricsMinutes.optional(),
    metricsWindowDays: metricsWindowDays.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Give at least one setting",
  });
export type UpdateResearchSettingsRequest = z.infer<typeof UpdateResearchSettingsRequestSchema>;

/**
 * The two frame objects of an extracted post (asset kind `research_frame`, `image/webp`):
 * `research.put_frames` refuses a sprite or a cover over its cap with `400`.
 */
export const RESEARCH_FRAME_LIMITS = {
  spriteBytes: 250 * KiB,
  coverBytes: 40 * KiB,
  /** Cells in one sprite (`cm signature --frames`, at most 12). */
  spriteCells: 12,
  /** Width of a cell and of the cover, in pixels. */
  cellWidth: 320,
} as const;

/**
 * Pacing and picking. Tasks of one platform are queued 60 to 120 s apart across the workspace
 * (`notBefore`, jittered); the `breakouts` policy picks posts at outlier 3 or more posted in the
 * last 30 days, at most 20 per listing; a page is refreshed at its cadence with ±20% jitter.
 */
export const RESEARCH_PACING = {
  minGapMs: 60_000,
  maxGapMs: 120_000,
  refreshJitter: 0.2,
} as const;

/** A post at this outlier score or more is a breakout. */
export const RESEARCH_BREAKOUT_OUTLIER = 3;
/** Breakouts the `breakouts` policy extracts are posted within this many days. */
export const RESEARCH_BREAKOUT_WINDOW_DAYS = 30;
/** Most extractions one listing queues under the `breakouts` policy. */
export const RESEARCH_BREAKOUTS_PER_LISTING = 20;
/** A page's breakout rate is the share of its last this-many posts at the breakout outlier. */
export const RESEARCH_BREAKOUT_RATE_POSTS = 30;

/** Scans: picks per scan (default and most), and posts per extract request. */
export const RESEARCH_SCAN_LIMITS = {
  topNDefault: 8,
  topNMax: 20,
  links: 20,
  extractPerRequest: 20,
  addPagesPerRequest: 20,
} as const;

/** Research tasks older than this are deleted by `research.thin_snapshots`. */
export const RESEARCH_TASK_RETENTION_DAYS = 90;
