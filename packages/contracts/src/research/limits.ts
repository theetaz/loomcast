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

/** What a workspace used today (its local day) and in total, against its limits. */
export const ResearchUsageSchema = z.object({
  listingsToday: z.number().int().min(0),
  extractionsToday: z.number().int().min(0),
  framesBytes: z.number().int().min(0),
  pages: z.number().int().min(0),
  limits: ResearchLimitsSchema,
  /** When the daily counts start again: the workspace's next local midnight. */
  resetsAt: z.iso.datetime({ offset: true }),
});
export type ResearchUsage = z.infer<typeof ResearchUsageSchema>;

/** `research.settings`: the two daily caps, within `RESEARCH_BUDGET_MAX`. */
export const UpdateResearchSettingsRequestSchema = z
  .object({
    listingsPerDay: z.number().int().min(1).max(RESEARCH_BUDGET_MAX.listingsPerDay).optional(),
    extractionsPerDay: z
      .number()
      .int()
      .min(1)
      .max(RESEARCH_BUDGET_MAX.extractionsPerDay)
      .optional(),
  })
  .refine((body) => body.listingsPerDay !== undefined || body.extractionsPerDay !== undefined, {
    message: "Give listingsPerDay or extractionsPerDay",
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
