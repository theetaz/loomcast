import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { RESEARCH_EVENT_GROUP_KEYS } from "../research/events";
import { IntelDepthSchema } from "../research/intel";
import { RESEARCH_SCAN_LIMITS, ResearchUsageSchema } from "../research/limits";
import { WorkspaceNicheSchema } from "../research/niche";
import {
  ResearchExtractPolicySchema,
  ResearchPageRefSchema,
  ResearchPageSchema,
  ResearchPageStatusSchema,
  ResearchRefreshCadenceSchema,
} from "../research/page";
import { ResearchPostKindSchema, ResearchPostSchema } from "../research/post";
import { ResearchPlatformSchema } from "../research/research";
import { ResearchTaskKindSchema, ResearchTaskSchema } from "../research/task";
import { StudioProjectSchema } from "../studio/project";
import { StudioRunStatusSchema } from "../studio/run";
import { REFERENCE_URL_MAX_LENGTH } from "../util/reference-url";
import { parseResearchProfile } from "../util/research-url";
import {
  CursorPageQuerySchema,
  csvEnumQuerySchema,
  OffsetPageQuerySchema,
  offsetPageSchema,
} from "./common";

// REST shapes of Research (spec 9a, the `research.*` and `niche.*` blocks of `routes.ts`).
// Invalid input is `400 validation_failed` with a `path`; refusals with a reason are `409
// conflict` with `details.reason`.

const unit = z.number().min(0).max(1);
const count = z.number().int().min(0);
const flag = z.enum(["true", "false"]).transform((value) => value === "true");

// ---------------------------------------------------------------------------------------------
// Pages

/** One line of "Add page": a profile link, or a handle with the platform picked beside it. */
export const AddResearchPageLineSchema = z
  .object({
    input: z.string().trim().min(1).max(REFERENCE_URL_MAX_LENGTH),
    platform: ResearchPlatformSchema.optional(),
  })
  .superRefine((line, ctx) => {
    if (parseResearchProfile(line.input, line.platform) === null) {
      ctx.addIssue({
        code: "custom",
        message:
          line.platform === undefined && !line.input.includes("/")
            ? "Pick the platform for a handle"
            : "Paste a profile link or a handle the platform allows",
        path: ["input"],
      });
    }
  });

/**
 * `research.pages.create`: up to 20 lines at once, all or nothing. A line that does not parse is
 * `400` with the path `pages.<i>.input`; a page the workspace already has is `409` with
 * `reason: "duplicate"` and `details.index`; past 100 pages `409` with `reason: "limit"`. Nothing
 * is fetched; each page's first listing is queued.
 */
export const CreateResearchPagesRequestSchema = z.object({
  pages: z.array(AddResearchPageLineSchema).min(1).max(RESEARCH_SCAN_LIMITS.addPagesPerRequest),
  refreshCadence: ResearchRefreshCadenceSchema.optional(),
  extractPolicy: ResearchExtractPolicySchema.optional(),
});
export type CreateResearchPagesRequest = z.infer<typeof CreateResearchPagesRequestSchema>;

export const CreateResearchPagesResponseSchema = z.object({
  pages: z.array(ResearchPageSchema),
});
export type CreateResearchPagesResponse = z.infer<typeof CreateResearchPagesResponseSchema>;

/**
 * `research.pages.update`. `judged` sets the judged part of relevance by hand and pins it; `null`
 * unpins it. A `suggested` page becomes `active` when tracked.
 */
export const UpdateResearchPageRequestSchema = z
  .object({
    status: ResearchPageStatusSchema.exclude(["suggested"]).optional(),
    refreshCadence: ResearchRefreshCadenceSchema.optional(),
    extractPolicy: ResearchExtractPolicySchema.optional(),
    judged: unit.nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Give at least one field",
  });
export type UpdateResearchPageRequest = z.infer<typeof UpdateResearchPageRequestSchema>;

export const RESEARCH_PAGE_SORTS = [
  "relevance",
  "followers",
  "median_views",
  "posts_per_week",
  "last_listed",
] as const;

export const ResearchPagesQuerySchema = z.object({
  status: ResearchPageStatusSchema.optional(),
  platform: ResearchPlatformSchema.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(RESEARCH_PAGE_SORTS).optional(),
});
export type ResearchPagesQuery = z.infer<typeof ResearchPagesQuerySchema>;

/** Length buckets of "Formats and length". */
export const RESEARCH_LENGTH_BUCKETS = [
  "under_15s",
  "15_30s",
  "30_60s",
  "60_180s",
  "over_180s",
] as const;
export type ResearchLengthBucket = (typeof RESEARCH_LENGTH_BUCKETS)[number];

/** Seconds each length bucket covers: `[from, to)`, `to` null for the last. */
export const RESEARCH_LENGTH_RANGES: Readonly<
  Record<ResearchLengthBucket, readonly [number, number | null]>
> = {
  under_15s: [0, 15],
  "15_30s": [15, 30],
  "30_60s": [30, 60],
  "60_180s": [60, 180],
  over_180s: [180, null],
};

/**
 * Length buckets in a query string: one bucket, a comma-separated list or the parameter repeated
 * (`length=15_30s,30_60s`). Posts of any of them match.
 */
const LengthBucketsQuerySchema = z
  .union([z.string(), z.array(z.string())])
  .transform((value) => (Array.isArray(value) ? value : [value]).flatMap((part) => part.split(",")))
  .pipe(z.array(z.enum(RESEARCH_LENGTH_BUCKETS)).min(1).max(RESEARCH_LENGTH_BUCKETS.length));

/** Share of a page's posts and their median outlier, per format or per length bucket. */
export const ResearchShareRowSchema = z.object({
  key: z.string(),
  posts: count,
  share: unit,
  medianOutlier: z.number().min(0).nullable(),
});
export type ResearchShareRow = z.infer<typeof ResearchShareRowSchema>;

/**
 * `research.pages.get`: the page with what its profile shows beside the tables: the 30-day change
 * of followers, the format and length bars (over its posts of the last 90 days), and the newest
 * page report note.
 */
export const ResearchPageDetailSchema = z.object({
  page: ResearchPageSchema,
  followersChange30d: z.number().int().nullable(),
  formats: z.array(ResearchShareRowSchema),
  lengths: z.array(ResearchShareRowSchema),
  latestReportEntryId: IdSchema.nullable(),
});
export type ResearchPageDetail = z.infer<typeof ResearchPageDetailSchema>;

/** One account snapshot (one a day at most). */
export const ResearchAccountSnapshotSchema = z.object({
  capturedOn: z.iso.date(),
  followers: count.nullable(),
  following: count.nullable(),
  postsCount: count.nullable(),
  medianViews: count.nullable(),
  source: z.string().nullable(),
});
export type ResearchAccountSnapshot = z.infer<typeof ResearchAccountSnapshotSchema>;

/**
 * `research.pages.history`: the account snapshots, oldest first, and posts per week (Monday
 * starts, the workspace's time zone) over the same span. `startsOn` is the first snapshot's day
 * ("History starts 4 Dec 2026"), null before any.
 */
export const ResearchPageHistorySchema = z.object({
  pageId: IdSchema,
  startsOn: z.iso.date().nullable(),
  snapshots: z.array(ResearchAccountSnapshotSchema),
  weeks: z.array(z.object({ weekStart: z.iso.date(), posts: count })),
});
export type ResearchPageHistory = z.infer<typeof ResearchPageHistorySchema>;

/** One weekday-by-hour cell: posts in it and their median outlier. */
export const ResearchScheduleCellSchema = z.object({
  posts: count,
  medianOutlier: z.number().min(0).nullable(),
});
export type ResearchScheduleCell = z.infer<typeof ResearchScheduleCellSchema>;

/**
 * `research.pages.schedule`: `cells[weekday][hour]` with Monday as 0, in `timeZone` (the
 * workspace's). `hasTimes` is false when no post has a posting time (Instagram without the
 * official API); the cells are then all empty.
 */
export const ResearchPageScheduleSchema = z.object({
  pageId: IdSchema,
  timeZone: z.string(),
  hasTimes: z.boolean(),
  cells: z.array(z.array(ResearchScheduleCellSchema).length(24)).length(7),
  postsPerWeek: z.number().min(0).nullable(),
  /** The median gap between posts, in hours. */
  typicalGapHours: z.number().min(0).nullable(),
  breakoutRate: unit.nullable(),
});
export type ResearchPageSchedule = z.infer<typeof ResearchPageScheduleSchema>;

// ---------------------------------------------------------------------------------------------
// Landscape

/** One page on the map: x relevance, y median views (or the alternative axes), area followers. */
export const ResearchLandscapePointSchema = z.object({
  page: ResearchPageRefSchema,
  relevance: unit.nullable(),
  medianViews: count.nullable(),
  followers: count.nullable(),
  breakoutRate: unit.nullable(),
  postsPerWeek: z.number().min(0).nullable(),
  lastBreakoutAt: TimestampSchema.nullable(),
});
export type ResearchLandscapePoint = z.infer<typeof ResearchLandscapePointSchema>;

/** What moved this week: a new breakout, or a page whose cadence or followers changed. */
export const RESEARCH_WEEK_CHANGE_KINDS = ["breakout", "cadence", "followers"] as const;
export const ResearchWeekChangeSchema = z.object({
  kind: z.enum(RESEARCH_WEEK_CHANGE_KINDS),
  page: ResearchPageRefSchema,
  /** The breakout, for `breakout`. */
  post: ResearchPostSchema.nullable(),
  /** The value before and now: posts a week for `cadence`, followers for `followers`. */
  before: z.number().nullable(),
  after: z.number().nullable(),
  at: TimestampSchema,
});
export type ResearchWeekChange = z.infer<typeof ResearchWeekChangeSchema>;

/**
 * `research.landscape`: the map, "Study first" (the top pages by `relevance × log(median views)`
 * with their last breakout) and "This week". Active and paused pages only.
 */
export const ResearchLandscapeSchema = z.object({
  niche: WorkspaceNicheSchema,
  points: z.array(ResearchLandscapePointSchema),
  studyFirst: z.array(
    z.object({
      page: ResearchPageRefSchema,
      score: z.number(),
      lastBreakout: ResearchPostSchema.nullable(),
    }),
  ),
  thisWeek: z.array(ResearchWeekChangeSchema),
});
export type ResearchLandscape = z.infer<typeof ResearchLandscapeSchema>;

export const ResearchLandscapeQuerySchema = z.object({
  /** Phase 4: relevance to a project instead of the niche. Ignored until then. */
  projectId: IdSchema.optional(),
});

// ---------------------------------------------------------------------------------------------
// Posts

export const RESEARCH_POST_SORTS = ["outlier", "views", "recent"] as const;

/** `research.posts.list` filters; `q` searches captions, hooks and transcripts. */
export const ResearchPostsQuerySchema = CursorPageQuerySchema.extend({
  pageId: IdSchema.optional(),
  platform: ResearchPlatformSchema.optional(),
  kind: ResearchPostKindSchema.optional(),
  /** Length buckets; posts without a known length never match. */
  length: LengthBucketsQuerySchema.optional(),
  minOutlier: z.coerce.number().min(0).max(10_000).optional(),
  since: TimestampSchema.optional(),
  extracted: flag.optional(),
  topic: z.string().trim().min(1).max(80).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  sort: z.enum(RESEARCH_POST_SORTS).optional(),
});
export type ResearchPostsQuery = z.infer<typeof ResearchPostsQuerySchema>;
export type ResearchPostsQueryInput = z.input<typeof ResearchPostsQuerySchema>;

/**
 * `research.posts.page`: the same filters and sorts as `research.posts.list`, read in numbered
 * pages with a total (the Posts tab's table and grid).
 */
export const ResearchPostsPageQuerySchema = OffsetPageQuerySchema.extend(
  ResearchPostsQuerySchema.omit({ cursor: true, limit: true }).shape,
);
export type ResearchPostsPageQuery = z.infer<typeof ResearchPostsPageQuerySchema>;
export type ResearchPostsPageQueryInput = z.input<typeof ResearchPostsPageQuerySchema>;

/**
 * One numbered page of posts. `lastUpdatedAt` is when the numbers of any post that matches were
 * last read ("Last updated 4 min ago"), null before any were.
 */
export const ResearchPostsPageSchema = offsetPageSchema(ResearchPostSchema).extend({
  lastUpdatedAt: TimestampSchema.nullable(),
});
export type ResearchPostsPage = z.infer<typeof ResearchPostsPageSchema>;

/**
 * `research.posts.extract`: up to 20 posts of one workspace. A post that is `queued` or `running`
 * answers its active task (`reused`); a `done` post is left alone without `force`
 * (`already_done`); images and text posts are `skipped`; over the daily cap a task is still made
 * and waits for the next day.
 */
export const ExtractResearchPostsRequestSchema = z.object({
  videoIds: z
    .array(IdSchema)
    .min(1)
    .max(RESEARCH_SCAN_LIMITS.extractPerRequest)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Name each post once" }),
  depth: IntelDepthSchema.default("full"),
  force: z.boolean().optional(),
});
export type ExtractResearchPostsRequest = z.input<typeof ExtractResearchPostsRequestSchema>;

export const RESEARCH_EXTRACT_OUTCOMES = ["queued", "reused", "already_done", "skipped"] as const;

export const ExtractResearchPostsResponseSchema = z.object({
  results: z.array(
    z.object({
      videoId: IdSchema,
      outcome: z.enum(RESEARCH_EXTRACT_OUTCOMES),
      task: ResearchTaskSchema.nullable(),
    }),
  ),
});
export type ExtractResearchPostsResponse = z.infer<typeof ExtractResearchPostsResponseSchema>;

/** `research.posts.toKnowledge`: the reference entry made (or found) for the post. */
export const ResearchPostReferenceResponseSchema = z.object({
  entryId: IdSchema,
  created: z.boolean(),
});

/**
 * `research.posts.toProject` ("Start a project from this post"): a project with the post as a
 * link source and, when the post has intel, a "Research breakdown" document and the sprite as an
 * image artifact on the same stored object. `clientRequestId` makes a repeat answer the first.
 */
export const CreateProjectFromResearchPostRequestSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  brief: z.string().trim().max(4_000).optional(),
  clientRequestId: IdSchema.optional(),
});
export type CreateProjectFromResearchPostRequest = z.infer<
  typeof CreateProjectFromResearchPostRequestSchema
>;

export const CreateProjectFromResearchPostResponseSchema = z.object({
  project: StudioProjectSchema,
  reused: z.boolean(),
});
export type CreateProjectFromResearchPostResponse = z.infer<
  typeof CreateProjectFromResearchPostResponseSchema
>;

/** `studio.projects.research`: the posts a project started from and the most relevant others. */
export const StudioProjectResearchSchema = z.object({
  inspiredBy: z.array(ResearchPostSchema),
  related: z.array(ResearchPostSchema).max(5),
});
export type StudioProjectResearch = z.infer<typeof StudioProjectResearchSchema>;

// ---------------------------------------------------------------------------------------------
// Tasks, usage, frames

export const ResearchTasksQuerySchema = CursorPageQuerySchema.extend({
  status: StudioRunStatusSchema.optional(),
  kind: ResearchTaskKindSchema.optional(),
  deviceId: IdSchema.optional(),
  pageId: IdSchema.optional(),
  scanId: IdSchema.optional(),
});
export type ResearchTasksQuery = z.infer<typeof ResearchTasksQuerySchema>;

/**
 * `research.events.list`: the activity feed, newest first. `groups` narrows it to kinds of the
 * Activity filter's groups (`pages`, `listings`, …); `pageId` to one page; `deviceId` to the
 * listings and extractions one Mac made.
 */
export const ResearchEventsQuerySchema = CursorPageQuerySchema.extend({
  groups: csvEnumQuerySchema(RESEARCH_EVENT_GROUP_KEYS).optional(),
  pageId: IdSchema.optional(),
  deviceId: IdSchema.optional(),
});
export type ResearchEventsQuery = z.infer<typeof ResearchEventsQuerySchema>;
export type ResearchEventsQueryInput = z.input<typeof ResearchEventsQuerySchema>;

/**
 * `research.frames.drop`: drops the oldest sprites of non-breakout posts until `freeBytes` are
 * freed (default: back under 90% of the budget). Covers stay.
 */
export const DropResearchFramesRequestSchema = z.object({
  freeBytes: z.number().int().min(1).optional(),
});
export const DropResearchFramesResponseSchema = z.object({
  droppedSprites: count,
  freedBytes: count,
  usage: ResearchUsageSchema,
});
export type DropResearchFramesResponse = z.infer<typeof DropResearchFramesResponseSchema>;
