import { z } from "zod";
import { JobErrorSchema } from "../api/jobs";
import { IdSchema, TimestampSchema } from "../common";
import { StudioRunDeviceSchema } from "../studio/run";
import { ResearchAccountSourceSchema, ResearchPlatformSchema } from "./research";
import { ResearchScanSummarySchema } from "./scan";

// A research page: a creator's or brand's account on one of the six platforms, stored as a
// `research_accounts` row. Adding a page fetches nothing; its first listing is queued. The bio,
// name, link and category are third-party text.

/** `suggested → active ⇄ paused → archived`. An archived page keeps its data and is never refreshed. */
export const RESEARCH_PAGE_STATUSES = ["suggested", "active", "paused", "archived"] as const;
export const ResearchPageStatusSchema = z.enum(RESEARCH_PAGE_STATUSES);
export type ResearchPageStatus = (typeof RESEARCH_PAGE_STATUSES)[number];

/** How often a page is listed by the `research.refresh` sweep. */
export const RESEARCH_REFRESH_CADENCES = ["daily", "weekly", "manual"] as const;
export const ResearchRefreshCadenceSchema = z.enum(RESEARCH_REFRESH_CADENCES);
export type ResearchRefreshCadence = (typeof RESEARCH_REFRESH_CADENCES)[number];

/**
 * What a listing extracts on its own: new `breakouts` (the default: outlier 3 or more, posted in
 * the last 30 days, at most 20), every new video post at depth `quick` (`all_new`), or nothing.
 */
export const RESEARCH_EXTRACT_POLICIES = ["breakouts", "all_new", "manual"] as const;
export const ResearchExtractPolicySchema = z.enum(RESEARCH_EXTRACT_POLICIES);
export type ResearchExtractPolicy = (typeof RESEARCH_EXTRACT_POLICIES)[number];

/**
 * Who listed the page last: the official Instagram API on the server, a studio Mac (`agent`), or
 * a person who pasted links (`manual`, Facebook).
 */
export const RESEARCH_LIST_SOURCES = ["official_api", "agent", "manual"] as const;
export const ResearchListSourceSchema = z.enum(RESEARCH_LIST_SOURCES);
export type ResearchListSource = (typeof RESEARCH_LIST_SOURCES)[number];

/** The relevance weights of spec 5g. A missing `topics` gives its weight to `keywords`. */
export const RESEARCH_RELEVANCE_WEIGHTS = {
  topics: 0.4,
  keywords: 0.2,
  formats: 0.2,
  judged: 0.2,
} as const;

const unit = z.number().min(0).max(1);
const count = z.number().int().min(0);

/**
 * The parts of a page's relevance, each 0 to 1 or null when unknown. `topics` and `judged` stay
 * null until labelling exists (phase 4) unless the owner pinned `judged`; `reason` is the
 * sentence that came with `judged`.
 */
export const ResearchRelevancePartsSchema = z.object({
  topics: unit.nullable(),
  keywords: unit.nullable(),
  formats: unit.nullable(),
  judged: unit.nullable(),
  reason: z.string().max(300).nullable(),
});
export type ResearchRelevanceParts = z.infer<typeof ResearchRelevancePartsSchema>;

/**
 * Relevance from its parts (spec 5g): `0.4 topics + 0.2 keywords + 0.2 formats + 0.2 judged`, with
 * the weight of each missing part spread over the parts that are known (a missing `topics` goes
 * to `keywords` first). Null when no part is known.
 */
export function researchRelevance(parts: ResearchRelevanceParts): number | null {
  const weights: Record<"topics" | "keywords" | "formats" | "judged", number> = {
    ...RESEARCH_RELEVANCE_WEIGHTS,
  };
  if (parts.topics === null && parts.keywords !== null) {
    weights.keywords += weights.topics;
    weights.topics = 0;
  }
  let sum = 0;
  let total = 0;
  for (const key of ["topics", "keywords", "formats", "judged"] as const) {
    const value = parts[key];
    if (value === null) continue;
    sum += weights[key] * value;
    total += weights[key];
  }
  return total === 0 ? null : Math.round((sum / total) * 1_000) / 1_000;
}

export const ResearchPageSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  platform: ResearchPlatformSchema,
  /** Lowercased, without `@`. */
  handle: z.string(),
  profileUrl: z.string(),
  displayName: z.string().nullable(),
  /**
   * A short-lived signed URL of the page's profile picture, stored in our storage (never the
   * platform's expiring address); null until one was fetched, and for platforms that give none.
   */
  avatarUrl: z.string().nullable(),
  /** How the page entered research ("Source"). */
  source: ResearchAccountSourceSchema,
  /** Who added it, when a person did; null for the server and for older pages. */
  addedBy: z.object({ id: IdSchema, name: z.string() }).nullable(),
  bio: z.string().nullable(),
  link: z.string().nullable(),
  category: z.string().nullable(),
  verified: z.boolean().nullable(),
  followers: count.nullable(),
  following: count.nullable(),
  postsCount: count.nullable(),
  status: ResearchPageStatusSchema,
  refreshCadence: ResearchRefreshCadenceSchema,
  extractPolicy: ResearchExtractPolicySchema,
  nextRefreshAt: TimestampSchema.nullable(),
  lastListedAt: TimestampSchema.nullable(),
  /** Null before the first listing. */
  listSource: ResearchListSourceSchema.nullable(),
  /** The Mac that made the last `agent` listing, for "Last listed … Mac mini". */
  lastListedDevice: StudioRunDeviceSchema.nullable(),
  /** What the source could not give, such as "12 newest posts, no dates" ("limited source"). */
  listLimits: z.array(z.string()),
  /** Why the last listing failed; null after a good one. */
  listError: JobErrorSchema.nullable(),
  postsPerWeek: z.number().min(0).nullable(),
  medianViews: count.nullable(),
  medianLikes: count.nullable(),
  engagementRate: z.number().min(0).nullable(),
  /** Share of the last 30 posts at outlier 3 or more. */
  breakoutRate: unit.nullable(),
  /** Breakouts posted in the last 90 days. */
  breakouts90d: count,
  /** When the newest breakout was posted, for the map's ring (14 days). */
  lastBreakoutAt: TimestampSchema.nullable(),
  /** Followers at up to 12 account snapshots, oldest first, for the table's sparkline. */
  followersTrend: z.array(count).max(12),
  /** 0 to 1; shown as 0 to 100. */
  relevance: unit.nullable(),
  relevanceParts: ResearchRelevancePartsSchema,
  /** True when the owner set `judged` by hand, which recomputing keeps. */
  relevancePinned: z.boolean(),
  /** Listed posts stored. */
  postCount: count,
  activeScan: ResearchScanSummarySchema.nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type ResearchPage = z.infer<typeof ResearchPageSchema>;

/** A page in a post, a card or a chip. */
export const ResearchPageRefSchema = ResearchPageSchema.pick({
  id: true,
  platform: true,
  handle: true,
  displayName: true,
  avatarUrl: true,
  profileUrl: true,
  followers: true,
  medianViews: true,
  status: true,
  listLimits: true,
});
export type ResearchPageRef = z.infer<typeof ResearchPageRefSchema>;
