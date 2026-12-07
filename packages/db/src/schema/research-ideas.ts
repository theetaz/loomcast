import {
  RESEARCH_IDEA_DEFAULTS,
  RESEARCH_IDEA_METHODS,
  RESEARCH_IDEA_RUN_STATUSES,
  RESEARCH_IDEA_STATUSES,
  RESEARCH_IDEA_TRIGGERS,
  RESEARCH_IDEA_TYPES,
  type ResearchIdeaCandidate,
  type ResearchIdeaEvidence,
  type ResearchIdeaMethod,
  type ResearchIdeaReason,
  type ResearchIdeaRunStatus,
  type ResearchIdeaSourceReport,
  type ResearchIdeaStats,
  type ResearchIdeaStatus,
  type ResearchIdeaTrigger,
  type ResearchIdeaType,
} from "@loomcast/contracts";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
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
import { createdAt, timestamptz, uuidPrimaryKey } from "./columns";
import { jobs } from "./jobs";
import { studioProjects } from "./studio";
import { users } from "./users";
import { workspaces } from "./workspaces";

function inList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(", "));
}

/** A ranked candidate as the run keeps it: the idea's fields before the cap and refinement. */
export interface StoredIdeaCandidate {
  key: string;
  type: ResearchIdeaType;
  title: string;
  angle: string;
  score: number;
  reasons: ResearchIdeaReason[];
  stats: ResearchIdeaStats;
  evidence: ResearchIdeaEvidence[];
  nicheTerms: string[];
  /** Niche fit, 0 to 1, as scored; a refinement scores the joined idea with the best of its parts. */
  fit?: number;
  terms: string[];
}

/**
 * A workspace's settings for the daily ideas. No row means `RESEARCH_IDEA_DEFAULTS`. `subreddits`
 * are stored without `r/`.
 */
export const researchIdeaSettings = pgTable(
  "research_idea_settings",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    perDay: smallint("per_day").notNull().default(RESEARCH_IDEA_DEFAULTS.perDay),
    windowDays: smallint("window_days").notNull().default(RESEARCH_IDEA_DEFAULTS.windowDays),
    outlierMin: real("outlier_min").notNull().default(RESEARCH_IDEA_DEFAULTS.outlierMin),
    minPages: smallint("min_pages").notNull().default(RESEARCH_IDEA_DEFAULTS.minPages),
    runHour: smallint("run_hour").notNull().default(RESEARCH_IDEA_DEFAULTS.runHour),
    redditEnabled: boolean("reddit_enabled").notNull().default(true),
    subreddits: text("subreddits")
      .array()
      .notNull()
      .default(sql.raw(`'{${RESEARCH_IDEA_DEFAULTS.reddit.subreddits.join(",")}}'::text[]`)),
    hackernewsEnabled: boolean("hackernews_enabled").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      "research_idea_settings_ranges_ck",
      sql`${t.perDay} between 1 and 20 and ${t.windowDays} between 7 and 180 and ${t.outlierMin} between 2 and 1000 and ${t.minPages} between 1 and 20 and ${t.runHour} between 0 and 23`,
    ),
  ],
);

/**
 * One day's ideas run of a workspace: what each source gave, the ranked candidates before the cap
 * (`candidates`, sent to the refinement) and the refinement job. One run per workspace and local
 * day; "Run now" starts the day's run again.
 */
export const researchIdeaRuns = pgTable(
  "research_idea_runs",
  {
    id: uuidPrimaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    status: text("status").$type<ResearchIdeaRunStatus>().notNull(),
    trigger: text("trigger").$type<ResearchIdeaTrigger>().notNull(),
    method: text("method").$type<ResearchIdeaMethod>().notNull().default("rules"),
    postsReport: jsonb("posts_report").$type<ResearchIdeaSourceReport>(),
    redditReport: jsonb("reddit_report").$type<ResearchIdeaSourceReport>(),
    hackernewsReport: jsonb("hackernews_report").$type<ResearchIdeaSourceReport>(),
    candidates: jsonb("candidates").$type<StoredIdeaCandidate[]>().notNull().default([]),
    /** The candidates as the refinement saw them, `c1`… in `candidates` order. */
    refineCandidates: jsonb("refine_candidates")
      .$type<ResearchIdeaCandidate[]>()
      .notNull()
      .default([]),
    refineJobId: uuid("refine_job_id").references(() => jobs.id, { onDelete: "set null" }),
    refineNote: text("refine_note"),
    error: text("error"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    finishedAt: timestamptz("finished_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("research_idea_runs_workspace_id_day_uq").on(t.workspaceId, t.day),
    index("research_idea_runs_refine_job_id_idx").on(t.refineJobId),
    check(
      "research_idea_runs_status_ck",
      sql`${t.status} in (${inList(RESEARCH_IDEA_RUN_STATUSES)})`,
    ),
    check(
      "research_idea_runs_trigger_ck",
      sql`${t.trigger} in (${inList(RESEARCH_IDEA_TRIGGERS)})`,
    ),
    check("research_idea_runs_method_ck", sql`${t.method} in (${inList(RESEARCH_IDEA_METHODS)})`),
  ],
);

/**
 * The ideas a run kept, `rank` 1 first. `key` names the topic across days; a person's status
 * (shortlisted, dismissed, made) follows the key to later days. Evidence texts are third-party.
 */
export const researchIdeas = pgTable(
  "research_ideas",
  {
    id: uuidPrimaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => researchIdeaRuns.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    key: text("key").notNull(),
    rank: integer("rank").notNull(),
    type: text("type").$type<ResearchIdeaType>().notNull(),
    title: text("title").notNull(),
    angle: text("angle").notNull(),
    score: real("score").notNull(),
    reasons: jsonb("reasons").$type<ResearchIdeaReason[]>().notNull().default([]),
    stats: jsonb("stats").$type<ResearchIdeaStats>().notNull(),
    evidence: jsonb("evidence").$type<ResearchIdeaEvidence[]>().notNull().default([]),
    nicheTerms: text("niche_terms").array().notNull().default(sql`'{}'::text[]`),
    /** The topic's strongest features, to recognise it on later days under another key. */
    terms: text("terms").array().notNull().default(sql`'{}'::text[]`),
    method: text("method").$type<ResearchIdeaMethod>().notNull().default("rules"),
    firstSeenOn: date("first_seen_on", { mode: "string" }).notNull(),
    daysTrending: integer("days_trending").notNull().default(1),
    status: text("status").$type<ResearchIdeaStatus>().notNull().default("new"),
    studioProjectId: uuid("studio_project_id").references(() => studioProjects.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex("research_ideas_run_id_key_uq").on(t.runId, t.key),
    index("research_ideas_workspace_id_day_rank_idx").on(t.workspaceId, t.day.desc(), t.rank),
    index("research_ideas_workspace_id_key_idx").on(t.workspaceId, t.key),
    index("research_ideas_studio_project_id_idx").on(t.studioProjectId),
    check("research_ideas_type_ck", sql`${t.type} in (${inList(RESEARCH_IDEA_TYPES)})`),
    check("research_ideas_status_ck", sql`${t.status} in (${inList(RESEARCH_IDEA_STATUSES)})`),
    check("research_ideas_method_ck", sql`${t.method} in (${inList(RESEARCH_IDEA_METHODS)})`),
    check(
      "research_ideas_numbers_ck",
      sql`${t.rank} >= 1 and ${t.score} between 0 and 100 and ${t.daysTrending} >= 1`,
    ),
  ],
);

export type ResearchIdeaSettingsRow = typeof researchIdeaSettings.$inferSelect;
export type ResearchIdeaRunRow = typeof researchIdeaRuns.$inferSelect;
export type NewResearchIdeaRunRow = typeof researchIdeaRuns.$inferInsert;
export type ResearchIdeaRow = typeof researchIdeas.$inferSelect;
export type NewResearchIdeaRow = typeof researchIdeas.$inferInsert;
