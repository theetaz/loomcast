import {
  INTEL_DEPTHS,
  INTEL_FRAME_ROLES,
  INTEL_SHOT_ROLES,
  INTEL_TEXT_SOURCES,
  type IntelDepth,
  type IntelFrameRole,
  type IntelShotRole,
  type JobError,
  RESEARCH_ACCOUNT_SOURCES,
  RESEARCH_AVAILABILITY,
  RESEARCH_BUDGETS,
  RESEARCH_EXTRACT_POLICIES,
  RESEARCH_EXTRACT_STATUSES,
  RESEARCH_LIST_SOURCES,
  RESEARCH_METRICS_DEFAULTS,
  RESEARCH_PAGE_STATUSES,
  RESEARCH_PLATFORMS,
  RESEARCH_POST_KINDS,
  RESEARCH_REFRESH_CADENCES,
  RESEARCH_SCAN_STATUSES,
  RESEARCH_THUMBNAIL_STATUSES,
  RESEARCH_VIDEO_SOURCES,
  type ResearchAccountSource,
  type ResearchAvailability,
  type ResearchExtractPolicy,
  type ResearchExtractStatus,
  type ResearchListSource,
  type ResearchPageStatus,
  type ResearchPlatform,
  type ResearchPostKind,
  type ResearchRefreshCadence,
  type ResearchRelevanceParts,
  type ResearchScanCounts,
  type ResearchScanStatus,
  type ResearchThumbnailStatus,
  type ResearchVideoSource,
  type SpriteLayout,
  type StudioRunProgress,
  type StudioRunWarning,
} from "@loomcast/contracts";
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { assets } from "./assets";
import { bytea, createdAt, timestamptz, tsvector, uuidPrimaryKey } from "./columns";
import { competitors } from "./competitors";
import { contentItems } from "./content";
import { devices } from "./devices";
import { studioRunStatus } from "./enums";
import { jobs } from "./jobs";
import { kbEntries } from "./kb";
import { studioRuns } from "./studio";
import { users } from "./users";
import { workspaces } from "./workspaces";

function inList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(", "));
}

/** A nullable text column that, when set, is one of `values`. */
function nullOrIn(column: unknown, values: readonly string[]) {
  return sql`${column} is null or ${column} in (${inList(values)})`;
}

/** Scan and task kinds, with the phase 4 values (`discover`, `label`) so the graph needs no check change. */
const RESEARCH_SCAN_KIND_VALUES = ["scan", "refresh", "discover"] as const;
const RESEARCH_TASK_KIND_VALUES = ["list", "extract", "label", "discover"] as const;
type ResearchScanKindValue = (typeof RESEARCH_SCAN_KIND_VALUES)[number];
type ResearchTaskKindValue = (typeof RESEARCH_TASK_KIND_VALUES)[number];

function nonNegative(...columns: unknown[]) {
  return sql.join(
    columns.map((column) => sql`coalesce(${column}, 0) >= 0`),
    sql` and `,
  );
}

/**
 * Accounts in a workspace's research: competitors followed on purpose (`tracked`) and accounts
 * whose videos an MCP client added (`discovered`). The handle is stored lowercased without `@`
 * (`research_accounts_handle_ck`), so `(workspace_id, platform, handle)` is unique as written.
 * `median_views` is the median of the account's most recent videos with views, recomputed by the
 * API whenever its videos change; `last_synced_at` is when the official API last read it.
 */
export const researchAccounts = pgTable(
  "research_accounts",
  {
    id: uuidPrimaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    platform: text("platform").$type<ResearchPlatform>().notNull(),
    handle: text("handle").notNull(),
    displayName: text("display_name"),
    followers: bigint("followers", { mode: "number" }),
    medianViews: bigint("median_views", { mode: "number" }),
    source: text("source").$type<ResearchAccountSource>().notNull(),
    competitorId: uuid("competitor_id").references(() => competitors.id, {
      onDelete: "set null",
    }),
    lastSyncedAt: timestamptz("last_synced_at"),
    notes: text("notes"),
    // Research pages (phase 3). `profile_url` is backfilled from the platform and handle; rows
    // written without one read as `researchProfileUrl(platform, handle)`.
    profileUrl: text("profile_url"),
    externalId: text("external_id"),
    bio: text("bio"),
    link: text("link"),
    category: text("category"),
    verified: boolean("verified"),
    following: bigint("following", { mode: "number" }),
    postsCount: integer("posts_count"),
    status: text("status").$type<ResearchPageStatus>().notNull().default("active"),
    refreshCadence: text("refresh_cadence")
      .$type<ResearchRefreshCadence>()
      .notNull()
      .default("weekly"),
    extractPolicy: text("extract_policy")
      .$type<ResearchExtractPolicy>()
      .notNull()
      .default("breakouts"),
    nextRefreshAt: timestamptz("next_refresh_at"),
    lastListedAt: timestamptz("last_listed_at"),
    listSource: text("list_source").$type<ResearchListSource>(),
    /** The Mac that made the last `agent` listing. */
    lastListedDeviceId: uuid("last_listed_device_id").references(() => devices.id, {
      onDelete: "set null",
    }),
    listStrategy: text("list_strategy"),
    /** What the source could not give ("12 newest posts, no dates"). */
    listLimits: text("list_limits").array().notNull().default(sql`'{}'::text[]`),
    listError: jsonb("list_error").$type<JobError>(),
    postsPerWeek: real("posts_per_week"),
    medianLikes: bigint("median_likes", { mode: "number" }),
    engagementRate: real("engagement_rate"),
    breakoutRate: real("breakout_rate"),
    relevance: real("relevance"),
    relevanceParts: jsonb("relevance_parts").$type<ResearchRelevanceParts>(),
    relevancePinned: boolean("relevance_pinned").notNull().default(false),
    /** The profile picture, downloaded once into storage (asset kind `research_media`). */
    avatarAssetId: uuid("avatar_asset_id").references(() => assets.id, { onDelete: "set null" }),
    /** When a picture was last looked for; it is looked for again after 30 days. */
    avatarCheckedAt: timestamptz("avatar_checked_at"),
    /** The person who added the page, when one did. */
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("research_accounts_workspace_id_status_next_refresh_at_idx").on(
      t.workspaceId,
      t.status,
      t.nextRefreshAt,
    ),
    index("research_accounts_handle_trgm_idx").using("gin", t.handle.op("gin_trgm_ops")),
    check("research_accounts_status_ck", sql`${t.status} in (${inList(RESEARCH_PAGE_STATUSES)})`),
    check(
      "research_accounts_refresh_cadence_ck",
      sql`${t.refreshCadence} in (${inList(RESEARCH_REFRESH_CADENCES)})`,
    ),
    check(
      "research_accounts_extract_policy_ck",
      sql`${t.extractPolicy} in (${inList(RESEARCH_EXTRACT_POLICIES)})`,
    ),
    check("research_accounts_list_source_ck", nullOrIn(t.listSource, RESEARCH_LIST_SOURCES)),
    check("research_accounts_bio_ck", sql`${t.bio} is null or char_length(${t.bio}) <= 2000`),
    check(
      "research_accounts_rates_ck",
      sql`coalesce(${t.breakoutRate}, 0) between 0 and 1 and coalesce(${t.relevance}, 0) between 0 and 1 and coalesce(${t.postsPerWeek}, 0) >= 0 and coalesce(${t.engagementRate}, 0) >= 0`,
    ),
    check(
      "research_accounts_page_counts_ck",
      nonNegative(t.following, t.postsCount, t.medianLikes),
    ),
    uniqueIndex("research_accounts_workspace_id_platform_handle_uq").on(
      t.workspaceId,
      t.platform,
      t.handle,
    ),
    index("research_accounts_competitor_id_idx").on(t.competitorId),
    index("research_accounts_avatar_asset_id_idx").on(t.avatarAssetId),
    check("research_accounts_platform_ck", sql`${t.platform} in (${inList(RESEARCH_PLATFORMS)})`),
    check("research_accounts_source_ck", sql`${t.source} in (${inList(RESEARCH_ACCOUNT_SOURCES)})`),
    check(
      "research_accounts_handle_ck",
      sql`${t.handle} = lower(${t.handle}) and char_length(${t.handle}) between 1 and 100`,
    ),
    check("research_accounts_counts_ck", nonNegative(t.followers, t.medianViews)),
  ],
);

/** Weighted search over a post: its hook (A), caption and topic (B). */
const RESEARCH_VIDEO_SEARCH_DOCUMENT = sql.raw(
  [
    "setweight(to_tsvector('english'::regconfig, coalesce(hook, '')), 'A')",
    "setweight(to_tsvector('english'::regconfig, coalesce(caption, '')), 'B')",
    "setweight(to_tsvector('english'::regconfig, coalesce(topic, '')), 'B')",
  ].join(" || "),
);

/**
 * Videos in a workspace's research, one row per platform video (`external_id` is the Instagram
 * shortcode, the TikTok or YouTube video id, …). The counts are the latest known totals;
 * `research_video_snapshots` keeps their history. `outlier_score` is `views / median_views` of the
 * account, recomputed with the median. `topic` is stored normalised (`normalizeTopic`), so the
 * leaderboard groups by it as is. Captions, hooks and notes are third-party text.
 */
export const researchVideos = pgTable(
  "research_videos",
  {
    id: uuidPrimaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => researchAccounts.id, { onDelete: "cascade" }),
    platform: text("platform").$type<ResearchPlatform>().notNull(),
    externalId: text("external_id").notNull(),
    url: text("url"),
    caption: text("caption"),
    postedAt: timestamptz("posted_at"),
    durationS: real("duration_s"),
    views: bigint("views", { mode: "number" }),
    likes: bigint("likes", { mode: "number" }),
    comments: bigint("comments", { mode: "number" }),
    shares: bigint("shares", { mode: "number" }),
    outlierScore: doublePrecision("outlier_score"),
    topic: text("topic"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    hook: text("hook"),
    format: text("format"),
    notes: text("notes"),
    source: text("source").$type<ResearchVideoSource>().notNull(),
    firstSeenAt: timestamptz("first_seen_at").notNull().defaultNow(),
    // Listing and extraction (phase 3).
    kind: text("kind").$type<ResearchPostKind>(),
    width: integer("width"),
    height: integer("height"),
    saves: bigint("saves", { mode: "number" }),
    isRepost: boolean("is_repost").notNull().default(false),
    postedAtApprox: boolean("posted_at_approx").notNull().default(false),
    availability: text("availability").$type<ResearchAvailability>().notNull().default("ok"),
    checkedAt: timestamptz("checked_at"),
    extractStatus: text("extract_status").$type<ResearchExtractStatus>().notNull().default("none"),
    extractError: jsonb("extract_error").$type<JobError>(),
    /** Our own published post, when this row is one of ours. */
    ownItemId: uuid("own_item_id").references(() => contentItems.id, { onDelete: "set null" }),
    /**
     * The post's thumbnail, downloaded once from the platform into storage (asset kind
     * `research_media`); the video itself is never stored. `thumbnail_source_url` is the
     * platform's address of it as the last listing gave it, kept only until it is fetched.
     */
    thumbnailAssetId: uuid("thumbnail_asset_id").references(() => assets.id, {
      onDelete: "set null",
    }),
    thumbnailSourceUrl: text("thumbnail_source_url"),
    thumbnailStatus: text("thumbnail_status")
      .$type<ResearchThumbnailStatus>()
      .notNull()
      .default("pending"),
    thumbnailAttempts: smallint("thumbnail_attempts").notNull().default(0),
    thumbnailCheckedAt: timestamptz("thumbnail_checked_at"),
    /** When the counts were last read from the platform. */
    metricsAt: timestamptz("metrics_at"),
    search: tsvector("search").generatedAlwaysAs(RESEARCH_VIDEO_SEARCH_DOCUMENT),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("research_videos_workspace_id_posted_at_idx").on(t.workspaceId, t.postedAt.desc()),
    index("research_videos_workspace_id_outlier_score_idx").on(
      t.workspaceId,
      t.outlierScore.desc().nullsLast(),
    ),
    index("research_videos_search_idx").using("gin", t.search),
    index("research_videos_own_item_id_idx").on(t.ownItemId),
    index("research_videos_thumbnail_asset_id_idx").on(t.thumbnailAssetId),
    index("research_videos_thumbnail_pending_idx")
      .on(t.workspaceId, t.thumbnailCheckedAt)
      .where(sql`${t.thumbnailStatus} = 'pending'`),
    check(
      "research_videos_thumbnail_status_ck",
      sql`${t.thumbnailStatus} in (${inList(RESEARCH_THUMBNAIL_STATUSES)})`,
    ),
    check("research_videos_kind_ck", nullOrIn(t.kind, RESEARCH_POST_KINDS)),
    check(
      "research_videos_availability_ck",
      sql`${t.availability} in (${inList(RESEARCH_AVAILABILITY)})`,
    ),
    check(
      "research_videos_extract_status_ck",
      sql`${t.extractStatus} in (${inList(RESEARCH_EXTRACT_STATUSES)})`,
    ),
    check("research_videos_size_ck", nonNegative(t.width, t.height, t.saves)),
    uniqueIndex("research_videos_workspace_id_platform_external_id_uq").on(
      t.workspaceId,
      t.platform,
      t.externalId,
    ),
    index("research_videos_account_id_posted_at_idx").on(t.accountId, t.postedAt.desc()),
    index("research_videos_workspace_id_topic_idx").on(t.workspaceId, t.topic),
    check("research_videos_platform_ck", sql`${t.platform} in (${inList(RESEARCH_PLATFORMS)})`),
    check("research_videos_source_ck", sql`${t.source} in (${inList(RESEARCH_VIDEO_SOURCES)})`),
    check(
      "research_videos_counts_ck",
      nonNegative(t.views, t.likes, t.comments, t.shares, t.outlierScore, t.durationS),
    ),
  ],
);

/** The counts of a research video each time they changed, newest first through the index. */
export const researchVideoSnapshots = pgTable(
  "research_video_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    videoId: uuid("video_id")
      .notNull()
      .references(() => researchVideos.id, { onDelete: "cascade" }),
    capturedAt: timestamptz("captured_at").notNull().defaultNow(),
    views: bigint("views", { mode: "number" }),
    likes: bigint("likes", { mode: "number" }),
    comments: bigint("comments", { mode: "number" }),
    shares: bigint("shares", { mode: "number" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("research_video_snapshots_video_id_captured_at_idx").on(t.videoId, t.capturedAt.desc()),
    check(
      "research_video_snapshots_counts_ck",
      nonNegative(t.views, t.likes, t.comments, t.shares),
    ),
  ],
);

/**
 * A workspace's niche, the anchor of every relevance score: one row per workspace, none until the
 * niche is first saved.
 */
export const workspaceNiches = pgTable("workspace_niches", {
  workspaceId: uuid("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  statement: text("statement"),
  keywords: text("keywords").array().notNull().default(sql`'{}'::text[]`),
  topics: text("topics").array().notNull().default(sql`'{}'::text[]`),
  audience: text("audience"),
  exclusions: text("exclusions").array().notNull().default(sql`'{}'::text[]`),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamptz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/**
 * A workspace's research caps: listings and extractions a day (its local day) and the bytes of
 * stored frames. No row means `RESEARCH_BUDGETS`.
 */
export const researchSettings = pgTable(
  "research_settings",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    listingsPerDay: integer("listings_per_day").notNull().default(RESEARCH_BUDGETS.listingsPerDay),
    extractionsPerDay: integer("extractions_per_day")
      .notNull()
      .default(RESEARCH_BUDGETS.extractionsPerDay),
    framesBudgetBytes: bigint("frames_budget_bytes", { mode: "number" })
      .notNull()
      .default(RESEARCH_BUDGETS.framesBytes),
    /** How often the numbers of recent posts are read again; 0 turns it off. */
    metricsRefreshMinutes: integer("metrics_refresh_minutes")
      .notNull()
      .default(RESEARCH_METRICS_DEFAULTS.refreshMinutes),
    /** Posts of this many recent days have their numbers refreshed. */
    metricsWindowDays: integer("metrics_window_days")
      .notNull()
      .default(RESEARCH_METRICS_DEFAULTS.windowDays),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      "research_settings_caps_ck",
      sql`${t.listingsPerDay} between 1 and 200 and ${t.extractionsPerDay} between 1 and 500 and ${t.framesBudgetBytes} >= 0`,
    ),
    check(
      "research_settings_metrics_ck",
      sql`(${t.metricsRefreshMinutes} = 0 or ${t.metricsRefreshMinutes} between 15 and 1440) and ${t.metricsWindowDays} between 1 and 90`,
    ),
  ],
);

/** A page's account numbers, at most one row a day. */
export const researchAccountSnapshots = pgTable(
  "research_account_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => researchAccounts.id, { onDelete: "cascade" }),
    capturedOn: date("captured_on", { mode: "string" }).notNull(),
    followers: bigint("followers", { mode: "number" }),
    following: bigint("following", { mode: "number" }),
    postsCount: integer("posts_count"),
    medianViews: bigint("median_views", { mode: "number" }),
    /** `official_api`, `agent` or `manual`, as the listing that wrote it. */
    source: text("source"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("research_account_snapshots_account_id_captured_on_uq").on(
      t.accountId,
      t.capturedOn,
    ),
    check(
      "research_account_snapshots_counts_ck",
      nonNegative(t.followers, t.following, t.postsCount, t.medianViews),
    ),
  ],
);

/** Search over intel: the hook's words (A) and the transcript (C). */
const RESEARCH_INTEL_SEARCH_DOCUMENT = sql.raw(
  [
    "setweight(to_tsvector('english'::regconfig, coalesce(hook ->> 'words', '')), 'A')",
    "setweight(to_tsvector('english'::regconfig, coalesce(transcript, '')), 'C')",
  ].join(" || "),
);

/**
 * What an extraction learned about a post (`PostIntel` v1 without its shots and frames), one row
 * per post. Every text is third-party. Hashes are the 64 bits as a signed `bigint`; `style_vec` is
 * 48 float32 values (192 bytes, little-endian).
 */
export const researchPostIntel = pgTable(
  "research_post_intel",
  {
    videoId: uuid("video_id")
      .primaryKey()
      .references(() => researchVideos.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    intelVersion: integer("intel_version").notNull(),
    depth: text("depth").$type<IntelDepth>().notNull(),
    reviewed: boolean("reviewed").notNull().default(false),
    durationS: real("duration_s"),
    aspect: text("aspect"),
    language: text("language"),
    transcript: text("transcript"),
    lines: jsonb("lines").$type<unknown[]>().notNull().default([]),
    hook: jsonb("hook").$type<Record<string, unknown>>(),
    beats: jsonb("beats").$type<unknown[]>().notNull().default([]),
    pacing: jsonb("pacing").$type<Record<string, unknown>>(),
    textStyle: jsonb("text_style").$type<Record<string, unknown>>(),
    captions: jsonb("captions").$type<Record<string, unknown>>(),
    voice: jsonb("voice").$type<Record<string, unknown>>(),
    music: jsonb("music").$type<Record<string, unknown>>(),
    sfx: jsonb("sfx").$type<unknown[]>().notNull().default([]),
    madeWith: jsonb("made_with").$type<Record<string, number>>().notNull().default({}),
    palette: jsonb("palette").$type<unknown[]>().notNull().default([]),
    cta: jsonb("cta").$type<Record<string, unknown>>(),
    summary: text("summary"),
    takeaways: jsonb("takeaways").$type<string[]>().notNull().default([]),
    engagement: jsonb("engagement").$type<Record<string, unknown>>(),
    warnings: jsonb("warnings").$type<StudioRunWarning[]>().notNull().default([]),
    hookPhash: bigint("hook_phash", { mode: "bigint" }),
    styleVec: bytea("style_vec"),
    styleCluster: integer("style_cluster"),
    coverAssetId: uuid("cover_asset_id").references(() => assets.id, { onDelete: "set null" }),
    spriteAssetId: uuid("sprite_asset_id").references(() => assets.id, { onDelete: "set null" }),
    spriteLayout: jsonb("sprite_layout").$type<SpriteLayout>(),
    cmVersion: text("cm_version"),
    deviceId: uuid("device_id").references(() => devices.id, { onDelete: "set null" }),
    studioRunId: uuid("studio_run_id").references(() => studioRuns.id, { onDelete: "set null" }),
    search: tsvector("search").generatedAlwaysAs(RESEARCH_INTEL_SEARCH_DOCUMENT),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("research_post_intel_search_idx").using("gin", t.search),
    index("research_post_intel_hook_words_trgm_idx").using(
      "gin",
      sql`(${t.hook} ->> 'words') gin_trgm_ops`,
    ),
    index("research_post_intel_workspace_id_style_cluster_idx").on(t.workspaceId, t.styleCluster),
    index("research_post_intel_workspace_id_hook_phash_idx").on(t.workspaceId, t.hookPhash),
    index("research_post_intel_cover_asset_id_idx").on(t.coverAssetId),
    index("research_post_intel_sprite_asset_id_idx").on(t.spriteAssetId),
    index("research_post_intel_studio_run_id_idx").on(t.studioRunId),
    check("research_post_intel_depth_ck", sql`${t.depth} in (${inList(INTEL_DEPTHS)})`),
    check(
      "research_post_intel_text_ck",
      sql`coalesce(char_length(${t.transcript}), 0) <= 60000 and coalesce(char_length(${t.summary}), 0) <= 2000`,
    ),
    check(
      "research_post_intel_style_vec_ck",
      sql`${t.styleVec} is null or octet_length(${t.styleVec}) = 192`,
    ),
  ],
);

/** The shots of an extracted post, replaced whole by each ingest. */
export const researchPostShots = pgTable(
  "research_post_shots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    videoId: uuid("video_id")
      .notNull()
      .references(() => researchVideos.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    startS: real("start_s").notNull(),
    endS: real("end_s").notNull(),
    madeWith: text("made_with"),
    route: text("route"),
    role: text("role").$type<IntelShotRole>(),
    shows: text("shows"),
    camera: text("camera"),
    transition: text("transition"),
    onScreenText: text("on_screen_text"),
    confidence: real("confidence"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("research_post_shots_video_id_idx_uq").on(t.videoId, t.idx),
    check("research_post_shots_role_ck", nullOrIn(t.role, INTEL_SHOT_ROLES)),
    check("research_post_shots_idx_ck", sql`${t.idx} >= 0 and ${t.endS} >= ${t.startS}`),
  ],
);

/**
 * The kept frames of an extracted post: one cell of its sprite each, with its signatures.
 * `workspace_id` is denormalised for the same-frame search over a workspace.
 */
export const researchFrames = pgTable(
  "research_frames",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    videoId: uuid("video_id")
      .notNull()
      .references(() => researchVideos.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    idx: smallint("idx").notNull(),
    shotIdx: integer("shot_idx"),
    tS: real("t_s").notNull(),
    role: text("role").$type<IntelFrameRole>().notNull(),
    phash: bigint("phash", { mode: "bigint" }).notNull(),
    dhash: bigint("dhash", { mode: "bigint" }).notNull(),
    palette: jsonb("palette").$type<unknown[]>().notNull().default([]),
    textDensity: real("text_density"),
    /** Text cover of a 3 × 3 grid, row by row, one byte (0 to 255) per cell. */
    layout: bytea("layout"),
    textSource: text("text_source"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("research_frames_video_id_idx_uq").on(t.videoId, t.idx),
    index("research_frames_workspace_id_phash_idx").on(t.workspaceId, t.phash),
    check("research_frames_role_ck", sql`${t.role} in (${inList(INTEL_FRAME_ROLES)})`),
    check("research_frames_text_source_ck", nullOrIn(t.textSource, INTEL_TEXT_SOURCES)),
    check("research_frames_layout_ck", sql`${t.layout} is null or octet_length(${t.layout}) = 9`),
    check("research_frames_idx_ck", sql`${t.idx} between 0 and 11`),
  ],
);

/**
 * "Scan now" and refreshes of a page. The status is derived from its tasks; one active scan per
 * page (`research_scans_one_active_uq`).
 */
export const researchScans = pgTable(
  "research_scans",
  {
    id: uuidPrimaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => researchAccounts.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ResearchScanKindValue>().notNull(),
    status: text("status").$type<ResearchScanStatus>().notNull(),
    /** `{topN, depth, links?}`. */
    requested: jsonb("requested").$type<Record<string, unknown>>().notNull(),
    counts: jsonb("counts")
      .$type<ResearchScanCounts>()
      .notNull()
      .default({ listed: 0, picked: 0, extracted: 0, failed: 0 }),
    reportJobId: uuid("report_job_id").references(() => jobs.id, { onDelete: "set null" }),
    reportEntryId: uuid("report_entry_id").references(() => kbEntries.id, {
      onDelete: "set null",
    }),
    error: jsonb("error").$type<JobError>(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    finishedAt: timestamptz("finished_at"),
  },
  (t) => [
    index("research_scans_account_id_created_at_idx").on(t.accountId, t.createdAt.desc()),
    index("research_scans_report_job_id_idx").on(t.reportJobId),
    uniqueIndex("research_scans_one_active_uq")
      .on(t.accountId)
      .where(sql`${t.status} in ('listing', 'extracting', 'reporting')`),
    check("research_scans_kind_ck", sql`${t.kind} in (${inList(RESEARCH_SCAN_KIND_VALUES)})`),
    check("research_scans_status_ck", sql`${t.status} in (${inList(RESEARCH_SCAN_STATUSES)})`),
  ],
);

/**
 * One unit of research work on a studio Mac, following its `research.run` job as a studio run
 * follows its `tool.run` job. Rows older than 90 days are deleted by `research.thin_snapshots`.
 */
export const researchTasks = pgTable(
  "research_tasks",
  {
    id: uuidPrimaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    scanId: uuid("scan_id").references(() => researchScans.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ResearchTaskKindValue>().notNull(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => researchAccounts.id, { onDelete: "cascade" }),
    videoId: uuid("video_id").references(() => researchVideos.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    /** Why a `list` task runs (`RESEARCH_LISTING_PURPOSES`): `metrics` for the numbers refresh. */
    purpose: text("purpose"),
    /** The tool's arguments, such as `{depth: "full"}`. */
    args: jsonb("args").$type<Record<string, unknown>>().notNull().default({}),
    status: studioRunStatus("status").notNull().default("queued"),
    progress: jsonb("progress").$type<StudioRunProgress>(),
    error: jsonb("error").$type<JobError>(),
    warnings: jsonb("warnings").$type<StudioRunWarning[]>().notNull().default([]),
    attempt: integer("attempt").notNull().default(1),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    deviceId: uuid("device_id").references(() => devices.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    startedAt: timestamptz("started_at"),
    finishedAt: timestamptz("finished_at"),
  },
  (t) => [
    index("research_tasks_workspace_id_status_created_at_idx").on(
      t.workspaceId,
      t.status,
      t.createdAt.desc(),
    ),
    index("research_tasks_video_id_idx").on(t.videoId),
    index("research_tasks_scan_id_idx").on(t.scanId),
    index("research_tasks_account_id_idx").on(t.accountId),
    uniqueIndex("research_tasks_job_id_uq").on(t.jobId).where(sql`${t.jobId} is not null`),
    check("research_tasks_kind_ck", sql`${t.kind} in (${inList(RESEARCH_TASK_KIND_VALUES)})`),
    check("research_tasks_target_ck", sql`${t.kind} <> 'extract' or ${t.videoId} is not null`),
    check("research_tasks_attempt_ck", sql`${t.attempt} >= 1`),
  ],
);

/**
 * The research activity feed, newest first: what happened to a workspace's research, written in
 * the transaction that made the change. `kind` is text without a check, so a new kind needs no
 * migration (see `RESEARCH_EVENT_KINDS`); `data` keeps the words the row needs once the page,
 * post, task or Mac it names is gone. Rows older than 180 days are deleted by
 * `research.thin_snapshots`.
 */
export const researchEvents = pgTable(
  "research_events",
  {
    id: uuidPrimaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    at: timestamptz("at").notNull().defaultNow(),
    accountId: uuid("account_id").references(() => researchAccounts.id, { onDelete: "set null" }),
    videoId: uuid("video_id").references(() => researchVideos.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => researchTasks.id, { onDelete: "set null" }),
    deviceId: uuid("device_id").references(() => devices.id, { onDelete: "set null" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("research_events_workspace_id_at_idx").on(t.workspaceId, t.at.desc(), t.id.desc()),
    index("research_events_workspace_id_kind_at_idx").on(t.workspaceId, t.kind, t.at.desc()),
    index("research_events_account_id_idx").on(t.accountId),
    index("research_events_video_id_idx").on(t.videoId),
    index("research_events_task_id_idx").on(t.taskId),
    index("research_events_device_id_idx").on(t.deviceId),
    check("research_events_kind_ck", sql`char_length(${t.kind}) between 1 and 60`),
  ],
);

export type ResearchAccountRow = typeof researchAccounts.$inferSelect;
export type NewResearchAccountRow = typeof researchAccounts.$inferInsert;
export type ResearchVideoRow = typeof researchVideos.$inferSelect;
export type NewResearchVideoRow = typeof researchVideos.$inferInsert;
export type ResearchVideoSnapshotRow = typeof researchVideoSnapshots.$inferSelect;
export type WorkspaceNicheRow = typeof workspaceNiches.$inferSelect;
export type ResearchSettingsRow = typeof researchSettings.$inferSelect;
export type ResearchAccountSnapshotRow = typeof researchAccountSnapshots.$inferSelect;
export type ResearchPostIntelRow = typeof researchPostIntel.$inferSelect;
export type NewResearchPostIntelRow = typeof researchPostIntel.$inferInsert;
export type ResearchPostShotRow = typeof researchPostShots.$inferSelect;
export type ResearchFrameRow = typeof researchFrames.$inferSelect;
export type ResearchScanRow = typeof researchScans.$inferSelect;
export type NewResearchScanRow = typeof researchScans.$inferInsert;
export type ResearchTaskRow = typeof researchTasks.$inferSelect;
export type NewResearchTaskRow = typeof researchTasks.$inferInsert;
export type ResearchEventRow = typeof researchEvents.$inferSelect;
export type NewResearchEventRow = typeof researchEvents.$inferInsert;
