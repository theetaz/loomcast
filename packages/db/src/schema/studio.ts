import {
  type JobError,
  type JsonObject,
  LIVE_SKILL_DRAFT_STATUSES,
  PROGRESS_STEPS,
  SKILL_NAME_RE,
  type SkillFile,
  type SkillRef,
  STUDIO_LIMITS,
  type StudioPlan,
  type StudioRunProgress,
  type StudioSourceFacts,
  type StudioStage,
} from "@loomcast/contracts";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { assets } from "./assets";
import { apiTokens } from "./auth";
import { createdAt, timestamptz, uuidPrimaryKey } from "./columns";
import { contentItems } from "./content";
import { conversations } from "./conversations";
import { devices } from "./devices";
import {
  referencePlatform,
  skillDraftStatus,
  skillKind,
  studioArtifactKind,
  studioArtifactOrigin,
  studioCommentTarget,
  studioCreatedVia,
  studioProjectStatus,
  studioRequestedVia,
  studioReviewState,
  studioRunExecutor,
  studioRunKind,
  studioRunStatus,
  studioSourceKind,
} from "./enums";
import { series } from "./formats";
import { jobs } from "./jobs";
import { kbEntries } from "./kb";
import { researchVideos } from "./research";
import { skills, skillVersions } from "./skills";
import { users } from "./users";
import { workspaces } from "./workspaces";

// Studio projects: one production each, from a base idea to a scheduled post. In code a project is
// always a `studioProject`, because "project" is the old name of a workspace. Every row below the
// project carries the project's id and is deleted with it; rows that a person or an agent wrote
// keep who did it as a user and, for an agent, the token it used (never a token value).

function inList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(", "));
}

/**
 * A project of a workspace. `pipeline` holds the ten stages (`StudioStage[]`, in `PROGRESS_STEPS`
 * order) as set by hand; statuses reported for the primary item are merged in when read.
 * `local_path` is where the work lives on the producer's machine and is unique per workspace, so
 * an agent can create a project for a content folder idempotently.
 */
export const studioProjects = pgTable(
  "studio_projects",
  {
    id: uuidPrimaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    brief: text("brief"),
    status: studioProjectStatus("status").notNull().default("active"),
    pipeline: jsonb("pipeline").$type<StudioStage[]>().notNull(),
    recipe: jsonb("recipe").$type<SkillRef>(),
    /** The project chat's current plan (`StudioPlan`), set by `studio.set_plan`; null for none. */
    plan: jsonb("plan").$type<StudioPlan>(),
    seriesId: uuid("series_id").references(() => series.id, { onDelete: "set null" }),
    localPath: text("local_path"),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    createdVia: studioCreatedVia("created_via").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    archivedAt: timestamptz("archived_at"),
  },
  (t) => [
    // Drizzle emits `DESC NULLS LAST`; list queries must order the same way to use the index.
    index("studio_projects_workspace_id_status_updated_at_idx").on(
      t.workspaceId,
      t.status,
      t.updatedAt.desc(),
    ),
    uniqueIndex("studio_projects_workspace_id_local_path_uq")
      .on(t.workspaceId, t.localPath)
      .where(sql`${t.localPath} is not null`),
    check("studio_projects_title_ck", sql`length(${t.title}) between 1 and 200`),
    check(
      "studio_projects_archived_ck",
      sql`(${t.status} = 'archived') = (${t.archivedAt} is not null)`,
    ),
    check("studio_projects_pipeline_ck", sql`jsonb_typeof(${t.pipeline}) = 'array'`),
  ],
);

/**
 * The Library items a project ended in; the lowest `position` is the primary one. An item belongs
 * to one project at most.
 */
export const studioProjectItems = pgTable(
  "studio_project_items",
  {
    studioProjectId: uuid("studio_project_id")
      .notNull()
      .references(() => studioProjects.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => contentItems.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: "studio_project_items_pk", columns: [t.studioProjectId, t.itemId] }),
    uniqueIndex("studio_project_items_item_id_uq").on(t.itemId),
    check("studio_project_items_position_ck", sql`${t.position} >= 0`),
  ],
);

/**
 * What a project starts from: a public post link, an uploaded `reference_media` asset, a Library
 * item or a Knowledge reference. Exactly the column of its kind is set. `facts` holds what the
 * tools measured (`StudioSourceFacts`), merged from each succeeded run.
 */
export const studioSources = pgTable(
  "studio_sources",
  {
    id: uuidPrimaryKey(),
    studioProjectId: uuid("studio_project_id")
      .notNull()
      .references(() => studioProjects.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    kind: studioSourceKind("kind").notNull(),
    url: text("url"),
    platform: referencePlatform("platform"),
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => contentItems.id, { onDelete: "cascade" }),
    kbEntryId: uuid("kb_entry_id").references(() => kbEntries.id, { onDelete: "cascade" }),
    /** The research post a link source was started from ("Start a project from this post"). */
    researchVideoId: uuid("research_video_id").references(() => researchVideos.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    note: text("note"),
    facts: jsonb("facts").$type<StudioSourceFacts>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("studio_sources_studio_project_id_created_at_idx").on(t.studioProjectId, t.createdAt),
    uniqueIndex("studio_sources_studio_project_id_url_uq").on(t.studioProjectId, t.url),
    index("studio_sources_asset_id_idx").on(t.assetId),
    index("studio_sources_item_id_idx").on(t.itemId),
    index("studio_sources_kb_entry_id_idx").on(t.kbEntryId),
    index("studio_sources_research_video_id_idx").on(t.researchVideoId),
    check(
      "studio_sources_kind_ck",
      sql`case ${t.kind}
        when 'link' then ${t.url} is not null and num_nonnulls(${t.assetId}, ${t.itemId}, ${t.kbEntryId}) = 0
        when 'upload' then ${t.assetId} is not null and num_nonnulls(${t.url}, ${t.itemId}, ${t.kbEntryId}) = 0
        when 'library_item' then ${t.itemId} is not null and num_nonnulls(${t.url}, ${t.assetId}, ${t.kbEntryId}) = 0
        when 'reference' then ${t.kbEntryId} is not null and num_nonnulls(${t.url}, ${t.assetId}, ${t.itemId}) = 0
      end`,
    ),
  ],
);

/**
 * One execution of a tool on a project or one of its sources. An `agent` run is a `tool.run` job
 * (`job_id`, unique); an `external` run was recorded by an agent that ran the tool itself.
 * Deleting a source keeps its runs, without the source.
 */
export const studioRuns = pgTable(
  "studio_runs",
  {
    id: uuidPrimaryKey(),
    studioProjectId: uuid("studio_project_id")
      .notNull()
      .references(() => studioProjects.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => studioSources.id, { onDelete: "set null" }),
    /** `tool` (a `tool.run` job), `review` (`studio.review`) or `skill` (`studio.run_skill`). */
    kind: studioRunKind("kind").notNull().default("tool"),
    /** A `PROGRESS_STEPS` key. */
    stage: text("stage"),
    /** A tool id, such as `cm.analyze`; `studio.review` or `studio.run_skill` for the others. */
    tool: text("tool").notNull(),
    /** The skill a `skill` run runs (`SkillRef`); set exactly for that kind. */
    skill: jsonb("skill").$type<SkillRef>(),
    args: jsonb("args").$type<JsonObject>().notNull().default({}),
    executor: studioRunExecutor("executor").notNull(),
    status: studioRunStatus("status").notNull().default("queued"),
    progress: jsonb("progress").$type<StudioRunProgress>(),
    summary: text("summary"),
    data: jsonb("data").$type<JsonObject>().notNull().default({}),
    error: jsonb("error").$type<JobError>(),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    deviceId: uuid("device_id").references(() => devices.id, { onDelete: "set null" }),
    requestedVia: studioRequestedVia("requested_via").notNull(),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    requestedByUser: uuid("requested_by_user").references(() => users.id, {
      onDelete: "set null",
    }),
    requestedByToken: uuid("requested_by_token").references(() => apiTokens.id, {
      onDelete: "set null",
    }),
    /** The run this one follows: the analysis a review checks. */
    parentRunId: uuid("parent_run_id").references((): AnyPgColumn => studioRuns.id, {
      onDelete: "set null",
    }),
    /** The run this one runs again ("Run again"). */
    retryOf: uuid("retry_of").references((): AnyPgColumn => studioRuns.id, {
      onDelete: "set null",
    }),
    /** Counts up with each automatic retry and each requeue after a lost lease. */
    attempt: integer("attempt").notNull().default(1),
    /** The client's id for the request that made it; a repeat answers this run. */
    clientRequestId: uuid("client_request_id"),
    /** The skill draft an author run (`studio.run_skill`, `skill_draft`) writes. */
    skillDraftId: uuid("skill_draft_id").references((): AnyPgColumn => skillDrafts.id, {
      onDelete: "set null",
    }),
    /** The chat model (a `CHAT_MODELS` id) that did a delegated step's work. */
    model: text("model"),
    createdAt: createdAt(),
    startedAt: timestamptz("started_at"),
    finishedAt: timestamptz("finished_at"),
  },
  (t) => [
    index("studio_runs_studio_project_id_created_at_idx").on(t.studioProjectId, t.createdAt.desc()),
    uniqueIndex("studio_runs_job_id_uq").on(t.jobId).where(sql`${t.jobId} is not null`),
    // Serves the active-duplicate check (same tool on a source while queued or running) and the
    // source foreign key.
    index("studio_runs_source_id_tool_status_idx").on(t.sourceId, t.tool, t.status),
    uniqueIndex("studio_runs_studio_project_id_client_request_id_uq")
      .on(t.studioProjectId, t.clientRequestId)
      .where(sql`${t.clientRequestId} is not null`),
    index("studio_runs_parent_run_id_idx").on(t.parentRunId),
    check("studio_runs_skill_ck", sql`(${t.kind} = 'skill') = (${t.skill} is not null)`),
    check("studio_runs_attempt_ck", sql`${t.attempt} >= 1`),
    check(
      "studio_runs_stage_ck",
      sql`${t.stage} is null or ${t.stage} in (${inList(PROGRESS_STEPS)})`,
    ),
    check("studio_runs_tool_ck", sql`length(${t.tool}) between 1 and 80`),
  ],
);

/**
 * What a run produced, a file someone uploaded, or an output an agent added. A text artifact keeps
 * its text inline; any other holds a `studio` asset, never both. Within a run each role's
 * artifacts are numbered by `position`, so a requeued run adds nothing twice.
 */
export const studioArtifacts = pgTable(
  "studio_artifacts",
  {
    id: uuidPrimaryKey(),
    studioProjectId: uuid("studio_project_id")
      .notNull()
      .references(() => studioProjects.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => studioRuns.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => studioSources.id, { onDelete: "set null" }),
    kind: studioArtifactKind("kind").notNull(),
    role: text("role").notNull(),
    /**
     * A `PROGRESS_STEPS` key: the stage the artifact belongs to. Set when it is written (named,
     * else the run's stage, else the one its role implies); null when none applies.
     */
    stage: text("stage"),
    title: text("title").notNull(),
    text: text("text"),
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "cascade" }),
    origin: studioArtifactOrigin("origin").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    position: integer("position").notNull().default(0),
    /** The chat model (a `CHAT_MODELS` id) that made it, for an output of a delegated step. */
    model: text("model"),
    createdByUser: uuid("created_by_user").references(() => users.id, { onDelete: "set null" }),
    createdByToken: uuid("created_by_token").references(() => apiTokens.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index("studio_artifacts_studio_project_id_created_at_idx").on(t.studioProjectId, t.createdAt),
    uniqueIndex("studio_artifacts_run_id_role_position_uq").on(t.runId, t.role, t.position),
    index("studio_artifacts_asset_id_idx").on(t.assetId),
    index("studio_artifacts_source_id_idx").on(t.sourceId),
    check("studio_artifacts_content_ck", sql`(${t.text} is null) <> (${t.assetId} is null)`),
    check("studio_artifacts_role_ck", sql`length(${t.role}) between 1 and 80`),
    check("studio_artifacts_position_ck", sql`${t.position} >= 0`),
    check(
      "studio_artifacts_stage_ck",
      sql`${t.stage} is null or ${t.stage} in (${inList(PROGRESS_STEPS)})`,
    ),
  ],
);

/** A markdown note of a project, by a person or by an agent through its token. */
export const studioNotes = pgTable(
  "studio_notes",
  {
    id: uuidPrimaryKey(),
    studioProjectId: uuid("studio_project_id")
      .notNull()
      .references(() => studioProjects.id, { onDelete: "cascade" }),
    title: text("title"),
    bodyMd: text("body_md").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    authorUser: uuid("author_user").references(() => users.id, { onDelete: "set null" }),
    authorToken: uuid("author_token").references(() => apiTokens.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("studio_notes_studio_project_id_created_at_idx").on(t.studioProjectId, t.createdAt),
  ],
);

/**
 * A flat comment on a project or one thing in it. `target_id` is null for the project, a stage key
 * for a stage, and the row's id otherwise; the API checks that the row belongs to the project.
 */
export const studioComments = pgTable(
  "studio_comments",
  {
    id: uuidPrimaryKey(),
    studioProjectId: uuid("studio_project_id")
      .notNull()
      .references(() => studioProjects.id, { onDelete: "cascade" }),
    targetType: studioCommentTarget("target_type").notNull(),
    targetId: text("target_id"),
    body: text("body").notNull(),
    authorUser: uuid("author_user").references(() => users.id, { onDelete: "set null" }),
    authorToken: uuid("author_token").references(() => apiTokens.id, { onDelete: "set null" }),
    resolvedAt: timestamptz("resolved_at"),
    resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("studio_comments_studio_project_id_created_at_idx").on(t.studioProjectId, t.createdAt),
    check(
      "studio_comments_target_ck",
      sql`(${t.targetType} = 'project') = (${t.targetId} is null)`,
    ),
    check("studio_comments_body_ck", sql`length(${t.body}) between 1 and 4000`),
  ],
);

/**
 * A skill drafted from a project's analysis, edited in the app and published by a person. `files`
 * are the draft's `SkillFile[]` (empty while the first author run drafts it); they are untrusted
 * until published. One live draft (`drafting`, `ready`, `failed`) per name, ignoring case, in a
 * workspace. `based_on_*` name the published version a fork started from; `run_id` is the newest
 * author run; `published_version_id` the version publishing made.
 */
export const skillDrafts = pgTable(
  "skill_drafts",
  {
    id: uuidPrimaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    studioProjectId: uuid("studio_project_id").references(() => studioProjects.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    kind: skillKind("kind").notNull().default("skill"),
    files: jsonb("files").$type<SkillFile[]>().notNull().default([]),
    status: skillDraftStatus("status").notNull().default("drafting"),
    basedOnSkillId: uuid("based_on_skill_id").references(() => skills.id, {
      onDelete: "set null",
    }),
    basedOnVersion: integer("based_on_version"),
    sourceArtifactIds: uuid("source_artifact_ids").array().notNull().default(sql`'{}'::uuid[]`),
    /** The notes for the author, in the person's words. */
    instruction: text("instruction"),
    runId: uuid("run_id").references((): AnyPgColumn => studioRuns.id, { onDelete: "set null" }),
    publishedVersionId: uuid("published_version_id").references(() => skillVersions.id, {
      onDelete: "set null",
    }),
    createdByUser: uuid("created_by_user").references(() => users.id, { onDelete: "set null" }),
    createdByToken: uuid("created_by_token").references(() => apiTokens.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex("skill_drafts_workspace_id_name_uq")
      .on(t.workspaceId, sql`lower(${t.name})`)
      .where(sql`${t.status} in (${inList(LIVE_SKILL_DRAFT_STATUSES)})`),
    index("skill_drafts_workspace_id_status_updated_at_idx").on(
      t.workspaceId,
      t.status,
      t.updatedAt.desc(),
    ),
    check("skill_drafts_name_ck", sql`${t.name} ~ ${sql.raw(`'${SKILL_NAME_RE.source}'`)}`),
    check("skill_drafts_based_on_ck", sql`${t.basedOnVersion} is null or ${t.basedOnVersion} >= 1`),
    check(
      "skill_drafts_instruction_ck",
      sql`${t.instruction} is null or length(${t.instruction}) between 1 and ${sql.raw(String(STUDIO_LIMITS.instruction))}`,
    ),
    check(
      "skill_drafts_source_artifacts_ck",
      sql`cardinality(${t.sourceArtifactIds}) <= ${sql.raw(String(STUDIO_LIMITS.contextArtifacts))}`,
    ),
  ],
);

/**
 * A stage review: the producer (or a person) asks the owner to look at a stage's work before
 * moving on, and a person approves it or asks for changes. A stage keeps every round, numbered
 * from 1 (`round`); at most one round per stage is open (`requested`) at a time, and asking again
 * while it is open updates it in place. `artifact_ids` are artifacts of the same project, checked
 * by the API (an artifact deleted later simply stops resolving).
 */
export const studioReviews = pgTable(
  "studio_reviews",
  {
    id: uuidPrimaryKey(),
    studioProjectId: uuid("studio_project_id")
      .notNull()
      .references(() => studioProjects.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    round: integer("round").notNull(),
    state: studioReviewState("state").notNull().default("requested"),
    summary: text("summary").notNull(),
    artifactIds: uuid("artifact_ids").array().notNull().default(sql`'{}'::uuid[]`),
    requestedByUser: uuid("requested_by_user").references(() => users.id, {
      onDelete: "set null",
    }),
    requestedByToken: uuid("requested_by_token").references(() => apiTokens.id, {
      onDelete: "set null",
    }),
    requestedAt: timestamptz("requested_at").notNull().defaultNow(),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamptz("decided_at"),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("studio_reviews_studio_project_id_stage_round_uq").on(
      t.studioProjectId,
      t.stage,
      t.round,
    ),
    // `requested` is a value the type is created with, so the predicate may compare it.
    uniqueIndex("studio_reviews_studio_project_id_stage_open_uq")
      .on(t.studioProjectId, t.stage)
      .where(sql`${t.state} = 'requested'`),
    check("studio_reviews_stage_ck", sql`${t.stage} in (${inList(PROGRESS_STEPS)})`),
    check("studio_reviews_round_ck", sql`${t.round} >= 1`),
    check(
      "studio_reviews_summary_ck",
      sql`length(${t.summary}) between 1 and ${sql.raw(String(STUDIO_LIMITS.reviewSummary))}`,
    ),
    check(
      "studio_reviews_artifact_ids_ck",
      sql`cardinality(${t.artifactIds}) <= ${sql.raw(String(STUDIO_LIMITS.reviewArtifacts))}`,
    ),
    check("studio_reviews_decided_ck", sql`(${t.state} = 'requested') = (${t.decidedAt} is null)`),
    check(
      "studio_reviews_note_ck",
      sql`(${t.state} <> 'changes_requested' or ${t.decisionNote} is not null) and (${t.decisionNote} is null or length(${t.decisionNote}) between 1 and ${sql.raw(String(STUDIO_LIMITS.reviewNote))})`,
    ),
  ],
);

export type StudioProjectRow = typeof studioProjects.$inferSelect;
export type NewStudioProjectRow = typeof studioProjects.$inferInsert;
export type StudioProjectItemRow = typeof studioProjectItems.$inferSelect;
export type StudioSourceRow = typeof studioSources.$inferSelect;
export type NewStudioSourceRow = typeof studioSources.$inferInsert;
export type StudioRunRow = typeof studioRuns.$inferSelect;
export type NewStudioRunRow = typeof studioRuns.$inferInsert;
export type StudioArtifactRow = typeof studioArtifacts.$inferSelect;
export type NewStudioArtifactRow = typeof studioArtifacts.$inferInsert;
export type StudioNoteRow = typeof studioNotes.$inferSelect;
export type NewStudioNoteRow = typeof studioNotes.$inferInsert;
export type StudioCommentRow = typeof studioComments.$inferSelect;
export type NewStudioCommentRow = typeof studioComments.$inferInsert;
export type SkillDraftRow = typeof skillDrafts.$inferSelect;
export type NewSkillDraftRow = typeof skillDrafts.$inferInsert;
export type StudioReviewRow = typeof studioReviews.$inferSelect;
export type NewStudioReviewRow = typeof studioReviews.$inferInsert;
