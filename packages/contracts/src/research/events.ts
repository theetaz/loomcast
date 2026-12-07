import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import {
  RESEARCH_IDEA_LIMITS,
  ResearchIdeaMethodSchema,
  ResearchIdeaTriggerSchema,
  ResearchIdeaTypeSchema,
} from "./ideas";
import { ResearchPlatformSchema } from "./research";

// The research activity feed: one row per thing that happened to a workspace's research, written
// by the server as it happens (`research_events`), newest first. Rows keep the words they need
// (a removed page's handle, a failure's reason) in `data`, so the feed still reads after the page,
// post, task or Mac it names is gone.
//
// Adding a kind takes three steps and no migration, since `research_events.kind` is plain text:
//
// 1. add the kind to `RESEARCH_EVENT_KINDS` (and to a group in `RESEARCH_EVENT_GROUPS`, so the
//    Activity filter offers it) and its data schema to `RESEARCH_EVENT_DATA`;
// 2. write it on the server with `recordResearchEvent(executor, ctx, {...})`
//    (apps/api/src/modules/research/events.ts), in the transaction that made the change;
// 3. word it in the web app's `eventText` (apps/web/src/features/research/activity/event-words.ts).
//
// Older web apps show an unknown kind as a plain line, so a new kind can ship server first.

export const RESEARCH_EVENT_KINDS = [
  "page_added",
  "page_removed",
  "page_paused",
  "page_resumed",
  "page_cadence_changed",
  "listing_done",
  "listing_failed",
  "breakout_detected",
  "extraction_queued",
  "extraction_done",
  "extraction_failed",
  "budget_hit",
  "thumbnails_backfilled",
  /** A day's ideas were ranked, or refined on a studio Mac. */
  "ideas_generated",
] as const;
export const ResearchEventKindSchema = z.enum(RESEARCH_EVENT_KINDS);
export type ResearchEventKind = (typeof RESEARCH_EVENT_KINDS)[number];

/** The Activity filter's groups of kinds. */
export const RESEARCH_EVENT_GROUPS = {
  pages: ["page_added", "page_removed", "page_paused", "page_resumed", "page_cadence_changed"],
  listings: ["listing_done", "listing_failed"],
  breakouts: ["breakout_detected"],
  extractions: ["extraction_queued", "extraction_done", "extraction_failed"],
  budgets: ["budget_hit"],
  media: ["thumbnails_backfilled"],
  ideas: ["ideas_generated"],
} as const satisfies Record<string, readonly ResearchEventKind[]>;
export type ResearchEventGroup = keyof typeof RESEARCH_EVENT_GROUPS;
export const RESEARCH_EVENT_GROUP_KEYS = Object.keys(RESEARCH_EVENT_GROUPS) as [
  ResearchEventGroup,
  ...ResearchEventGroup[],
];

/** Who or what listed a page: as `RESEARCH_LIST_SOURCES`. */
const listedBy = z.enum(["official_api", "agent", "manual"]);
/** Why a listing ran: a page's first, its scheduled refresh, the numbers refresh, or a scan. */
export const RESEARCH_LISTING_PURPOSES = ["first", "refresh", "metrics", "scan", "manual"] as const;
const purpose = z.enum(RESEARCH_LISTING_PURPOSES);
const count = z.number().int().min(0);
const reason = z.object({ code: z.string().max(80), message: z.string().max(500) });
const pageWords = z.object({ handle: z.string().max(100), platform: ResearchPlatformSchema });

/** The `data` of each kind, as the server writes it. */
export const RESEARCH_EVENT_DATA = {
  page_added: pageWords.extend({ source: z.string().max(40) }),
  page_removed: pageWords.extend({ posts: count }),
  page_paused: pageWords,
  page_resumed: pageWords,
  page_cadence_changed: pageWords.extend({ from: z.string().max(20), to: z.string().max(20) }),
  listing_done: pageWords.extend({
    listedBy,
    purpose: purpose.nullable(),
    created: count,
    updated: count,
    breakouts: count,
  }),
  listing_failed: pageWords.extend({ listedBy: listedBy.nullable(), reason }),
  breakout_detected: pageWords.extend({
    outlierScore: z.number().min(0),
    views: count.nullable(),
    caption: z.string().max(200).nullable(),
  }),
  extraction_queued: z.object({ posts: count, depth: z.string().max(10) }),
  extraction_done: pageWords.extend({ caption: z.string().max(200).nullable() }),
  extraction_failed: pageWords.extend({ caption: z.string().max(200).nullable(), reason }),
  budget_hit: z.object({
    budget: z.enum(["listings", "extractions", "frames"]),
    cap: count,
    resetsAt: TimestampSchema.nullable(),
  }),
  thumbnails_backfilled: z.object({
    stored: count,
    failed: count,
    avatars: count,
    remaining: count,
  }),
  ideas_generated: z.object({
    /** How many ideas the day keeps. */
    ideas: count,
    /** The workspace's local day, `YYYY-MM-DD`. */
    day: z.string().max(10),
    runId: IdSchema,
    trigger: ResearchIdeaTriggerSchema,
    /** `rules` when the ranking wrote them, `model` once a studio Mac refined them. */
    method: ResearchIdeaMethodSchema,
    /** Whether a refinement on a studio Mac is still to come. */
    refining: z.boolean(),
    /** The best idea of the day, if any. */
    top: z
      .object({
        title: z.string().max(RESEARCH_IDEA_LIMITS.title),
        score: z.number().min(0).max(100),
        type: ResearchIdeaTypeSchema,
      })
      .nullable(),
  }),
} as const satisfies Record<ResearchEventKind, z.ZodType>;
export type ResearchEventData<K extends ResearchEventKind> = z.infer<
  (typeof RESEARCH_EVENT_DATA)[K]
>;

/** The page an event names, as it is now (or as the event wrote it down, once removed). */
export const ResearchEventPageSchema = z.object({
  /** Null once the page was removed. */
  id: IdSchema.nullable(),
  platform: ResearchPlatformSchema,
  handle: z.string(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export type ResearchEventPage = z.infer<typeof ResearchEventPageSchema>;

/** The post an event names, with its stored thumbnail. */
export const ResearchEventPostSchema = z.object({
  id: IdSchema,
  url: z.string().nullable(),
  caption: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  outlierScore: z.number().min(0).nullable(),
  views: count.nullable(),
});
export type ResearchEventPost = z.infer<typeof ResearchEventPostSchema>;

/**
 * One row of the activity feed. `kind` is any string, so an older client reads events it does not
 * know yet; `data` is the kind's data (`RESEARCH_EVENT_DATA`), third-party text included.
 */
export const ResearchEventSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  kind: z.string().min(1).max(60),
  at: TimestampSchema,
  page: ResearchEventPageSchema.nullable(),
  post: ResearchEventPostSchema.nullable(),
  /** The Mac that did the work, for listings and extractions on a studio Mac. */
  device: z.object({ id: IdSchema, name: z.string() }).nullable(),
  /** The person who did it, when one did. */
  actor: z.object({ id: IdSchema, name: z.string() }).nullable(),
  taskId: IdSchema.nullable(),
  data: z.record(z.string(), z.unknown()),
});
export type ResearchEvent = z.infer<typeof ResearchEventSchema>;
