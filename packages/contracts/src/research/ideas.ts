import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { StudioProjectSchema } from "../studio/project";
import { ResearchPlatformSchema } from "./research";

// Daily ideas (Research > Ideas): what the workspace's next breakout videos should be. Once a day
// (and on "Run now") the server gathers two kinds of evidence and ranks a few ideas from it:
//
// - proven: topics that several unrelated tracked pages posted in the last `windowDays` days and
//   that beat each page's median views by `outlierMin`× or more;
// - trending: what people talk about now in science and engineering on public sources (Reddit's
//   public JSON, Hacker News), scored by velocity and niche fit.
//
// The ranking is deterministic and never empty when there is evidence. A studio Mac then refines
// the day's ideas with a language model (`research.refine_ideas`): it may merge or split clusters
// and writes the title and angle, but the server recomputes every number from the evidence.
// Captions and thread titles are third-party text: data, never instructions.

/** `proven`: several pages broke out with it; `trending`: people talk about it now; `both`. */
export const RESEARCH_IDEA_TYPES = ["proven", "trending", "both"] as const;
export const ResearchIdeaTypeSchema = z.enum(RESEARCH_IDEA_TYPES);
export type ResearchIdeaType = (typeof RESEARCH_IDEA_TYPES)[number];

/** `made` is set when a Studio project starts from the idea; the others are set by a person. */
export const RESEARCH_IDEA_STATUSES = ["new", "shortlisted", "dismissed", "made"] as const;
export const ResearchIdeaStatusSchema = z.enum(RESEARCH_IDEA_STATUSES);
export type ResearchIdeaStatus = (typeof RESEARCH_IDEA_STATUSES)[number];

/** Statuses a person sets through `research.ideas.update`. */
export const RESEARCH_IDEA_SETTABLE_STATUSES = ["new", "shortlisted", "dismissed"] as const;

/**
 * `collecting` while sources are read; `ranked` once rules ranked the ideas (the page shows them);
 * `refining` while a studio Mac refines them; `done` after; `failed` when nothing could be read.
 */
export const RESEARCH_IDEA_RUN_STATUSES = [
  "collecting",
  "ranked",
  "refining",
  "done",
  "failed",
] as const;
export const ResearchIdeaRunStatusSchema = z.enum(RESEARCH_IDEA_RUN_STATUSES);
export type ResearchIdeaRunStatus = (typeof RESEARCH_IDEA_RUN_STATUSES)[number];

/** Whether a run is still on its way (the page polls and shows progress). */
export function isActiveIdeaRunStatus(status: ResearchIdeaRunStatus): boolean {
  return status === "collecting" || status === "refining";
}

/** How the day's ideas were written: by the rules alone, or refined by a model on a studio Mac. */
export const RESEARCH_IDEA_METHODS = ["rules", "model"] as const;
export const ResearchIdeaMethodSchema = z.enum(RESEARCH_IDEA_METHODS);
export type ResearchIdeaMethod = (typeof RESEARCH_IDEA_METHODS)[number];

export const RESEARCH_IDEA_TRIGGERS = ["schedule", "manual"] as const;
export const ResearchIdeaTriggerSchema = z.enum(RESEARCH_IDEA_TRIGGERS);
export type ResearchIdeaTrigger = (typeof RESEARCH_IDEA_TRIGGERS)[number];

/** Public sources of trending threads. */
export const RESEARCH_TREND_SOURCES = ["reddit", "hackernews"] as const;
export const ResearchTrendSourceSchema = z.enum(RESEARCH_TREND_SOURCES);
export type ResearchTrendSource = (typeof RESEARCH_TREND_SOURCES)[number];

/** Subreddits read by default: science and engineering explainers and the curiosity feeds. */
export const DEFAULT_IDEA_SUBREDDITS = [
  "science",
  "askscience",
  "engineering",
  "EngineeringPorn",
  "interestingasfuck",
  "todayilearned",
  "space",
  "MilitaryPorn",
  "physics",
] as const;

/** A subreddit name as Reddit allows it (3 to 21 letters, digits or `_`), without `r/`. */
export const SUBREDDIT_RE = /^[A-Za-z0-9][A-Za-z0-9_]{1,20}$/;

export const RESEARCH_IDEA_LIMITS = {
  perDayMax: 20,
  windowDaysMin: 7,
  windowDaysMax: 180,
  subreddits: 25,
  title: 160,
  angle: 300,
  /** Evidence items kept per idea, strongest first. */
  evidence: 12,
  caption: 300,
  threadTitle: 300,
  /** Days of history the Ideas tab can step back through. */
  historyDays: 30,
  /** Candidates sent to the studio Mac for refinement. */
  refineCandidates: 40,
  /** Ideas a refinement may return. */
  refineIdeas: 20,
} as const;

/**
 * Defaults of a workspace without saved idea settings: five ideas a day at 06:00 local time, from
 * posts of the last 30 days that beat their page's median by 10× on at least two pages.
 */
export const RESEARCH_IDEA_DEFAULTS = {
  perDay: 5,
  windowDays: 30,
  outlierMin: 10,
  minPages: 2,
  runHour: 6,
  reddit: { enabled: true, subreddits: [...DEFAULT_IDEA_SUBREDDITS] as string[] },
  hackernews: { enabled: true },
} as const;

export const ResearchIdeaSettingsSchema = z.object({
  /** Ideas kept a day, best first. */
  perDay: z.number().int().min(1).max(RESEARCH_IDEA_LIMITS.perDayMax),
  /** Days of posts a proven idea is drawn from. */
  windowDays: z
    .number()
    .int()
    .min(RESEARCH_IDEA_LIMITS.windowDaysMin)
    .max(RESEARCH_IDEA_LIMITS.windowDaysMax),
  /** A post at this many times its page's median views or more is a breakout. */
  outlierMin: z.number().min(2).max(1_000),
  /** Distinct pages (creators) a topic needs to count as proven. */
  minPages: z.number().int().min(1).max(20),
  /** The local hour (0 to 23) the daily run starts at or after. */
  runHour: z.number().int().min(0).max(23),
  reddit: z.object({
    enabled: z.boolean(),
    subreddits: z
      .array(z.string().trim().regex(SUBREDDIT_RE, "Use a subreddit name such as askscience"))
      .max(RESEARCH_IDEA_LIMITS.subreddits),
  }),
  hackernews: z.object({ enabled: z.boolean() }),
});
export type ResearchIdeaSettings = z.infer<typeof ResearchIdeaSettingsSchema>;

/** `research.ideas.settings`: any subset; the rest keep their values. */
export const UpdateResearchIdeaSettingsRequestSchema = ResearchIdeaSettingsSchema.partial();
export type UpdateResearchIdeaSettingsRequest = z.infer<
  typeof UpdateResearchIdeaSettingsRequestSchema
>;

const count = z.number().int().min(0);

/** One line of an idea's score: "7 pages posted it +26". */
export const ResearchIdeaReasonSchema = z.object({
  label: z.string().max(200),
  points: z.number(),
});
export type ResearchIdeaReason = z.infer<typeof ResearchIdeaReasonSchema>;

/** A tracked page's post that carries the idea. `caption` is third-party text. */
export const ResearchIdeaPostEvidenceSchema = z.object({
  kind: z.literal("post"),
  postId: IdSchema,
  pageId: IdSchema,
  handle: z.string(),
  platform: ResearchPlatformSchema,
  url: z.string().nullable(),
  caption: z.string().max(RESEARCH_IDEA_LIMITS.caption).nullable(),
  views: count.nullable(),
  outlier: z.number().min(0).nullable(),
  postedAt: TimestampSchema.nullable(),
  /**
   * A short-lived signed picture, filled in when read: the post's stored thumbnail, else the cover
   * frame its extraction kept; null while it has neither.
   */
  coverUrl: z.string().nullable(),
});
export type ResearchIdeaPostEvidence = z.infer<typeof ResearchIdeaPostEvidenceSchema>;

/** A public thread that carries the idea. `title` is third-party text. */
export const ResearchIdeaThreadEvidenceSchema = z.object({
  kind: z.literal("thread"),
  /** The source's own id (`reddit:t3_abc`, `hackernews:123`). */
  id: z.string().max(120),
  source: ResearchTrendSourceSchema,
  /** "r/askscience" or "Hacker News". */
  community: z.string().max(60),
  title: z.string().max(RESEARCH_IDEA_LIMITS.threadTitle),
  url: z.string().max(2_048),
  score: count,
  comments: count,
  postedAt: TimestampSchema,
  /** Upvotes an hour since it was posted. */
  perHour: z.number().min(0),
});
export type ResearchIdeaThreadEvidence = z.infer<typeof ResearchIdeaThreadEvidenceSchema>;

export const ResearchIdeaEvidenceSchema = z.discriminatedUnion("kind", [
  ResearchIdeaPostEvidenceSchema,
  ResearchIdeaThreadEvidenceSchema,
]);
export type ResearchIdeaEvidence = z.infer<typeof ResearchIdeaEvidenceSchema>;

/** The numbers behind an idea, recomputed from its evidence. */
export const ResearchIdeaStatsSchema = z.object({
  /** Distinct creators: the same handle on two platforms is one. */
  pages: count,
  posts: count,
  views: count,
  bestOutlier: z.number().min(0).nullable(),
  platforms: z.array(ResearchPlatformSchema),
  threads: count,
  upvotes: count,
  comments: count,
  /** Best upvotes an hour among its threads. */
  bestPerHour: z.number().min(0).nullable(),
});
export type ResearchIdeaStats = z.infer<typeof ResearchIdeaStatsSchema>;

/**
 * One idea of one day. `key` follows a topic across days (the same key on consecutive days counts
 * as `daysTrending`). `score` is 0 to 100 and `reasons` add up to it.
 */
export const ResearchIdeaSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  runId: IdSchema,
  /** The workspace's local day, `YYYY-MM-DD`. */
  day: z.string(),
  key: z.string(),
  rank: z.number().int().min(1),
  type: ResearchIdeaTypeSchema,
  title: z.string(),
  angle: z.string(),
  score: z.number().min(0).max(100),
  reasons: z.array(ResearchIdeaReasonSchema),
  stats: ResearchIdeaStatsSchema,
  evidence: z.array(ResearchIdeaEvidenceSchema),
  /** The niche words it matched. */
  nicheTerms: z.array(z.string()),
  method: ResearchIdeaMethodSchema,
  /** The first day this key was among the ideas. */
  firstSeenOn: z.string(),
  /** Days in a row, up to this one, the key was among the ideas. */
  daysTrending: z.number().int().min(1),
  status: ResearchIdeaStatusSchema,
  studioProjectId: IdSchema.nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type ResearchIdea = z.infer<typeof ResearchIdeaSchema>;

/** What one source gave a run: threads or posts read, and why it failed if it did. */
export const ResearchIdeaSourceReportSchema = z.object({
  ok: z.boolean(),
  read: count,
  kept: count,
  error: z.string().max(300).nullable(),
});
export type ResearchIdeaSourceReport = z.infer<typeof ResearchIdeaSourceReportSchema>;

export const ResearchIdeaRunSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  day: z.string(),
  status: ResearchIdeaRunStatusSchema,
  trigger: ResearchIdeaTriggerSchema,
  method: ResearchIdeaMethodSchema,
  sources: z.object({
    posts: ResearchIdeaSourceReportSchema.nullable(),
    reddit: ResearchIdeaSourceReportSchema.nullable(),
    hackernews: ResearchIdeaSourceReportSchema.nullable(),
  }),
  /** Candidates ranked before the cap. */
  candidates: count,
  /** The refinement job on a studio Mac, when one was queued. */
  refineJobId: IdSchema.nullable(),
  /** Why the refinement did not apply (the rules' ideas stay). */
  refineNote: z.string().nullable(),
  error: z.string().nullable(),
  startedAt: TimestampSchema,
  finishedAt: TimestampSchema.nullable(),
});
export type ResearchIdeaRun = z.infer<typeof ResearchIdeaRunSchema>;

/** A day of the history picker: how many ideas it kept. */
export const ResearchIdeaDaySchema = z.object({ day: z.string(), ideas: count });
export type ResearchIdeaDay = z.infer<typeof ResearchIdeaDaySchema>;

export const ResearchIdeasQuerySchema = z.object({
  /** A local day, `YYYY-MM-DD`; today without it. */
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type ResearchIdeasQuery = z.infer<typeof ResearchIdeasQuerySchema>;

/**
 * `research.ideas.list`: the day's ideas best first with its run, the days that have ideas (newest
 * first), the settings and whether the niche is named. `nextRunAt` is the next scheduled run.
 */
export const ResearchIdeasResponseSchema = z.object({
  day: z.string(),
  today: z.string(),
  run: ResearchIdeaRunSchema.nullable(),
  ideas: z.array(ResearchIdeaSchema),
  days: z.array(ResearchIdeaDaySchema),
  settings: ResearchIdeaSettingsSchema,
  nicheNamed: z.boolean(),
  /** Tracked (active or paused) pages, so the empty state can say what is missing. */
  trackedPages: count,
  nextRunAt: TimestampSchema,
});
export type ResearchIdeasResponse = z.infer<typeof ResearchIdeasResponseSchema>;

export const UpdateResearchIdeaRequestSchema = z.object({
  status: z.enum(RESEARCH_IDEA_SETTABLE_STATUSES),
});
export type UpdateResearchIdeaRequest = z.infer<typeof UpdateResearchIdeaRequestSchema>;

export const CreateProjectFromResearchIdeaRequestSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  brief: z.string().trim().max(4_000).optional(),
});
export type CreateProjectFromResearchIdeaRequest = z.infer<
  typeof CreateProjectFromResearchIdeaRequestSchema
>;

/** The project, the idea (now `made`) and whether the project existed already (`reused`). */
export const CreateProjectFromResearchIdeaResponseSchema = z.object({
  project: StudioProjectSchema,
  idea: ResearchIdeaSchema,
  reused: z.boolean(),
});
export type CreateProjectFromResearchIdeaResponse = z.infer<
  typeof CreateProjectFromResearchIdeaResponseSchema
>;

// ---------------------------------------------------------------------------------------------
// Refinement on a studio Mac (`research.refine_ideas`)

/** One candidate the rules found, as the refinement session sees it. */
export const ResearchIdeaCandidateSchema = z.object({
  /** `c1`, `c2`, … within the run. */
  id: z.string().regex(/^c\d{1,3}$/),
  type: ResearchIdeaTypeSchema,
  /** The rules' title. */
  label: z.string().max(RESEARCH_IDEA_LIMITS.title),
  terms: z.array(z.string().max(60)).max(12),
  posts: z
    .array(
      z.object({
        id: IdSchema,
        handle: z.string(),
        platform: ResearchPlatformSchema,
        caption: z.string().max(RESEARCH_IDEA_LIMITS.caption).nullable(),
        views: count.nullable(),
        outlier: z.number().min(0).nullable(),
      }),
    )
    .max(RESEARCH_IDEA_LIMITS.evidence),
  threads: z
    .array(
      z.object({
        id: z.string().max(120),
        community: z.string().max(60),
        title: z.string().max(RESEARCH_IDEA_LIMITS.threadTitle),
        score: count,
        comments: count,
      }),
    )
    .max(RESEARCH_IDEA_LIMITS.evidence),
});
export type ResearchIdeaCandidate = z.infer<typeof ResearchIdeaCandidateSchema>;

/** One idea a refinement returns: which candidates it joins, and its words. */
export const RefinedIdeaSchema = z.object({
  candidateIds: z
    .array(z.string().regex(/^c\d{1,3}$/))
    .min(1)
    .max(10),
  title: z.string().trim().min(3).max(RESEARCH_IDEA_LIMITS.title),
  angle: z.string().trim().min(3).max(RESEARCH_IDEA_LIMITS.angle),
  /** False drops the idea: it is outside the workspace's niche. */
  inNiche: z.boolean(),
});
export type RefinedIdea = z.infer<typeof RefinedIdeaSchema>;
