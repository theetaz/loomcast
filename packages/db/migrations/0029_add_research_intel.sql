CREATE TABLE "research_account_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"captured_on" date NOT NULL,
	"followers" bigint,
	"following" bigint,
	"posts_count" integer,
	"median_views" bigint,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_account_snapshots_counts_ck" CHECK (coalesce("research_account_snapshots"."followers", 0) >= 0 and coalesce("research_account_snapshots"."following", 0) >= 0 and coalesce("research_account_snapshots"."posts_count", 0) >= 0 and coalesce("research_account_snapshots"."median_views", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "research_frames" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"video_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"idx" smallint NOT NULL,
	"shot_idx" integer,
	"t_s" real NOT NULL,
	"role" text NOT NULL,
	"phash" bigint NOT NULL,
	"dhash" bigint NOT NULL,
	"palette" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"text_density" real,
	"layout" "bytea",
	"text_source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_frames_role_ck" CHECK ("research_frames"."role" in ('hook', 'shot', 'end')),
	CONSTRAINT "research_frames_text_source_ck" CHECK ("research_frames"."text_source" is null or "research_frames"."text_source" in ('ocr', 'heuristic')),
	CONSTRAINT "research_frames_layout_ck" CHECK ("research_frames"."layout" is null or octet_length("research_frames"."layout") = 9),
	CONSTRAINT "research_frames_idx_ck" CHECK ("research_frames"."idx" between 0 and 11)
);
--> statement-breakpoint
CREATE TABLE "research_post_intel" (
	"video_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"intel_version" integer NOT NULL,
	"depth" text NOT NULL,
	"reviewed" boolean DEFAULT false NOT NULL,
	"duration_s" real,
	"aspect" text,
	"language" text,
	"transcript" text,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"hook" jsonb,
	"beats" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pacing" jsonb,
	"text_style" jsonb,
	"captions" jsonb,
	"voice" jsonb,
	"music" jsonb,
	"sfx" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"made_with" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"palette" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cta" jsonb,
	"summary" text,
	"takeaways" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"engagement" jsonb,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"hook_phash" bigint,
	"style_vec" "bytea",
	"style_cluster" integer,
	"cover_asset_id" uuid,
	"sprite_asset_id" uuid,
	"sprite_layout" jsonb,
	"cm_version" text,
	"device_id" uuid,
	"studio_run_id" uuid,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english'::regconfig, coalesce(hook ->> 'words', '')), 'A') || setweight(to_tsvector('english'::regconfig, coalesce(transcript, '')), 'C')) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_post_intel_depth_ck" CHECK ("research_post_intel"."depth" in ('quick', 'full')),
	CONSTRAINT "research_post_intel_text_ck" CHECK (coalesce(char_length("research_post_intel"."transcript"), 0) <= 60000 and coalesce(char_length("research_post_intel"."summary"), 0) <= 2000),
	CONSTRAINT "research_post_intel_style_vec_ck" CHECK ("research_post_intel"."style_vec" is null or octet_length("research_post_intel"."style_vec") = 192)
);
--> statement-breakpoint
CREATE TABLE "research_post_shots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"video_id" uuid NOT NULL,
	"idx" integer NOT NULL,
	"start_s" real NOT NULL,
	"end_s" real NOT NULL,
	"made_with" text,
	"route" text,
	"role" text,
	"shows" text,
	"camera" text,
	"transition" text,
	"on_screen_text" text,
	"confidence" real,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_post_shots_role_ck" CHECK ("research_post_shots"."role" is null or "research_post_shots"."role" in ('hook', 'context', 'info', 'proof', 'turn', 'payoff', 'cta', 'mood')),
	CONSTRAINT "research_post_shots_idx_ck" CHECK ("research_post_shots"."idx" >= 0 and "research_post_shots"."end_s" >= "research_post_shots"."start_s")
);
--> statement-breakpoint
CREATE TABLE "research_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"requested" jsonb NOT NULL,
	"counts" jsonb DEFAULT '{"listed":0,"picked":0,"extracted":0,"failed":0}'::jsonb NOT NULL,
	"report_job_id" uuid,
	"report_entry_id" uuid,
	"error" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "research_scans_kind_ck" CHECK ("research_scans"."kind" in ('scan', 'refresh', 'discover')),
	CONSTRAINT "research_scans_status_ck" CHECK ("research_scans"."status" in ('listing', 'extracting', 'reporting', 'done', 'partial', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "research_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"listings_per_day" integer DEFAULT 60 NOT NULL,
	"extractions_per_day" integer DEFAULT 150 NOT NULL,
	"frames_budget_bytes" bigint DEFAULT 2147483648 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_settings_caps_ck" CHECK ("research_settings"."listings_per_day" between 1 and 200 and "research_settings"."extractions_per_day" between 1 and 500 and "research_settings"."frames_budget_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "research_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"scan_id" uuid,
	"kind" text NOT NULL,
	"account_id" uuid NOT NULL,
	"video_id" uuid,
	"label" text NOT NULL,
	"args" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "studio_run_status" DEFAULT 'queued' NOT NULL,
	"progress" jsonb,
	"error" jsonb,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"job_id" uuid,
	"device_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "research_tasks_kind_ck" CHECK ("research_tasks"."kind" in ('list', 'extract', 'label', 'discover')),
	CONSTRAINT "research_tasks_target_ck" CHECK ("research_tasks"."kind" <> 'extract' or "research_tasks"."video_id" is not null),
	CONSTRAINT "research_tasks_attempt_ck" CHECK ("research_tasks"."attempt" >= 1)
);
--> statement-breakpoint
CREATE TABLE "workspace_niches" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"statement" text,
	"keywords" text[] DEFAULT '{}'::text[] NOT NULL,
	"topics" text[] DEFAULT '{}'::text[] NOT NULL,
	"audience" text,
	"exclusions" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "research_accounts" DROP CONSTRAINT "research_accounts_platform_ck";--> statement-breakpoint
ALTER TABLE "research_videos" DROP CONSTRAINT "research_videos_platform_ck";--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "profile_url" text;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "bio" text;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "link" text;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "verified" boolean;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "following" bigint;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "posts_count" integer;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "refresh_cadence" text DEFAULT 'weekly' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "extract_policy" text DEFAULT 'breakouts' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "next_refresh_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "last_listed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "list_source" text;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "last_listed_device_id" uuid;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "list_strategy" text;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "list_limits" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "list_error" jsonb;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "posts_per_week" real;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "median_likes" bigint;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "engagement_rate" real;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "breakout_rate" real;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "relevance" real;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "relevance_parts" jsonb;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "relevance_pinned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "width" integer;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "height" integer;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "saves" bigint;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "is_repost" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "posted_at_approx" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "availability" text DEFAULT 'ok' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "extract_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "extract_error" jsonb;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "own_item_id" uuid;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english'::regconfig, coalesce(hook, '')), 'A') || setweight(to_tsvector('english'::regconfig, coalesce(caption, '')), 'B') || setweight(to_tsvector('english'::regconfig, coalesce(topic, '')), 'B')) STORED;--> statement-breakpoint
ALTER TABLE "studio_sources" ADD COLUMN "research_video_id" uuid;--> statement-breakpoint
ALTER TABLE "research_account_snapshots" ADD CONSTRAINT "research_account_snapshots_account_id_research_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."research_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_frames" ADD CONSTRAINT "research_frames_video_id_research_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."research_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_frames" ADD CONSTRAINT "research_frames_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_post_intel" ADD CONSTRAINT "research_post_intel_video_id_research_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."research_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_post_intel" ADD CONSTRAINT "research_post_intel_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_post_intel" ADD CONSTRAINT "research_post_intel_cover_asset_id_assets_id_fk" FOREIGN KEY ("cover_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_post_intel" ADD CONSTRAINT "research_post_intel_sprite_asset_id_assets_id_fk" FOREIGN KEY ("sprite_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_post_intel" ADD CONSTRAINT "research_post_intel_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_post_intel" ADD CONSTRAINT "research_post_intel_studio_run_id_studio_runs_id_fk" FOREIGN KEY ("studio_run_id") REFERENCES "public"."studio_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_post_shots" ADD CONSTRAINT "research_post_shots_video_id_research_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."research_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_scans" ADD CONSTRAINT "research_scans_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_scans" ADD CONSTRAINT "research_scans_account_id_research_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."research_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_scans" ADD CONSTRAINT "research_scans_report_job_id_jobs_id_fk" FOREIGN KEY ("report_job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_scans" ADD CONSTRAINT "research_scans_report_entry_id_kb_entries_id_fk" FOREIGN KEY ("report_entry_id") REFERENCES "public"."kb_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_scans" ADD CONSTRAINT "research_scans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_settings" ADD CONSTRAINT "research_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_tasks" ADD CONSTRAINT "research_tasks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_tasks" ADD CONSTRAINT "research_tasks_scan_id_research_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."research_scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_tasks" ADD CONSTRAINT "research_tasks_account_id_research_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."research_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_tasks" ADD CONSTRAINT "research_tasks_video_id_research_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."research_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_tasks" ADD CONSTRAINT "research_tasks_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_tasks" ADD CONSTRAINT "research_tasks_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_tasks" ADD CONSTRAINT "research_tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_niches" ADD CONSTRAINT "workspace_niches_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_niches" ADD CONSTRAINT "workspace_niches_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "research_account_snapshots_account_id_captured_on_uq" ON "research_account_snapshots" USING btree ("account_id","captured_on");--> statement-breakpoint
CREATE UNIQUE INDEX "research_frames_video_id_idx_uq" ON "research_frames" USING btree ("video_id","idx");--> statement-breakpoint
CREATE INDEX "research_frames_workspace_id_phash_idx" ON "research_frames" USING btree ("workspace_id","phash");--> statement-breakpoint
CREATE INDEX "research_post_intel_search_idx" ON "research_post_intel" USING gin ("search");--> statement-breakpoint
CREATE INDEX "research_post_intel_hook_words_trgm_idx" ON "research_post_intel" USING gin (("hook" ->> 'words') gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "research_post_intel_workspace_id_style_cluster_idx" ON "research_post_intel" USING btree ("workspace_id","style_cluster");--> statement-breakpoint
CREATE INDEX "research_post_intel_workspace_id_hook_phash_idx" ON "research_post_intel" USING btree ("workspace_id","hook_phash");--> statement-breakpoint
CREATE INDEX "research_post_intel_cover_asset_id_idx" ON "research_post_intel" USING btree ("cover_asset_id");--> statement-breakpoint
CREATE INDEX "research_post_intel_sprite_asset_id_idx" ON "research_post_intel" USING btree ("sprite_asset_id");--> statement-breakpoint
CREATE INDEX "research_post_intel_studio_run_id_idx" ON "research_post_intel" USING btree ("studio_run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "research_post_shots_video_id_idx_uq" ON "research_post_shots" USING btree ("video_id","idx");--> statement-breakpoint
CREATE INDEX "research_scans_account_id_created_at_idx" ON "research_scans" USING btree ("account_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "research_scans_report_job_id_idx" ON "research_scans" USING btree ("report_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "research_scans_one_active_uq" ON "research_scans" USING btree ("account_id") WHERE "research_scans"."status" in ('listing', 'extracting', 'reporting');--> statement-breakpoint
CREATE INDEX "research_tasks_workspace_id_status_created_at_idx" ON "research_tasks" USING btree ("workspace_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "research_tasks_video_id_idx" ON "research_tasks" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "research_tasks_scan_id_idx" ON "research_tasks" USING btree ("scan_id");--> statement-breakpoint
CREATE INDEX "research_tasks_account_id_idx" ON "research_tasks" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "research_tasks_job_id_uq" ON "research_tasks" USING btree ("job_id") WHERE "research_tasks"."job_id" is not null;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_last_listed_device_id_devices_id_fk" FOREIGN KEY ("last_listed_device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_videos" ADD CONSTRAINT "research_videos_own_item_id_content_items_id_fk" FOREIGN KEY ("own_item_id") REFERENCES "public"."content_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_sources" ADD CONSTRAINT "studio_sources_research_video_id_research_videos_id_fk" FOREIGN KEY ("research_video_id") REFERENCES "public"."research_videos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_accounts_workspace_id_status_next_refresh_at_idx" ON "research_accounts" USING btree ("workspace_id","status","next_refresh_at");--> statement-breakpoint
CREATE INDEX "research_accounts_handle_trgm_idx" ON "research_accounts" USING gin ("handle" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "research_videos_workspace_id_posted_at_idx" ON "research_videos" USING btree ("workspace_id","posted_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "research_videos_workspace_id_outlier_score_idx" ON "research_videos" USING btree ("workspace_id","outlier_score" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "research_videos_search_idx" ON "research_videos" USING gin ("search");--> statement-breakpoint
CREATE INDEX "research_videos_own_item_id_idx" ON "research_videos" USING btree ("own_item_id");--> statement-breakpoint
CREATE INDEX "studio_sources_research_video_id_idx" ON "studio_sources" USING btree ("research_video_id");--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_status_ck" CHECK ("research_accounts"."status" in ('suggested', 'active', 'paused', 'archived'));--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_refresh_cadence_ck" CHECK ("research_accounts"."refresh_cadence" in ('daily', 'weekly', 'manual'));--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_extract_policy_ck" CHECK ("research_accounts"."extract_policy" in ('breakouts', 'all_new', 'manual'));--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_list_source_ck" CHECK ("research_accounts"."list_source" is null or "research_accounts"."list_source" in ('official_api', 'agent', 'manual'));--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_bio_ck" CHECK ("research_accounts"."bio" is null or char_length("research_accounts"."bio") <= 2000);--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_rates_ck" CHECK (coalesce("research_accounts"."breakout_rate", 0) between 0 and 1 and coalesce("research_accounts"."relevance", 0) between 0 and 1 and coalesce("research_accounts"."posts_per_week", 0) >= 0 and coalesce("research_accounts"."engagement_rate", 0) >= 0);--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_page_counts_ck" CHECK (coalesce("research_accounts"."following", 0) >= 0 and coalesce("research_accounts"."posts_count", 0) >= 0 and coalesce("research_accounts"."median_likes", 0) >= 0);--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_platform_ck" CHECK ("research_accounts"."platform" in ('instagram', 'tiktok', 'youtube', 'facebook', 'threads', 'x'));--> statement-breakpoint
ALTER TABLE "research_videos" ADD CONSTRAINT "research_videos_kind_ck" CHECK ("research_videos"."kind" is null or "research_videos"."kind" in ('reel', 'short', 'video', 'image', 'carousel', 'text'));--> statement-breakpoint
ALTER TABLE "research_videos" ADD CONSTRAINT "research_videos_availability_ck" CHECK ("research_videos"."availability" in ('ok', 'login_required', 'private_or_removed', 'geo_blocked'));--> statement-breakpoint
ALTER TABLE "research_videos" ADD CONSTRAINT "research_videos_extract_status_ck" CHECK ("research_videos"."extract_status" in ('none', 'queued', 'running', 'done', 'failed', 'skipped'));--> statement-breakpoint
ALTER TABLE "research_videos" ADD CONSTRAINT "research_videos_size_ck" CHECK (coalesce("research_videos"."width", 0) >= 0 and coalesce("research_videos"."height", 0) >= 0 and coalesce("research_videos"."saves", 0) >= 0);--> statement-breakpoint
ALTER TABLE "research_videos" ADD CONSTRAINT "research_videos_platform_ck" CHECK ("research_videos"."platform" in ('instagram', 'tiktok', 'youtube', 'facebook', 'threads', 'x'));--> statement-breakpoint
-- Backfill (hand-written). Competitors become research pages and their analysed scan videos become
-- research posts with quick intel. Idempotent; nothing is deleted.
-- 1. A research account that already names a live competitor's profile is linked to it.
UPDATE "research_accounts" AS ra
SET "competitor_id" = c."id", "source" = 'tracked'
FROM "competitors" AS c
WHERE ra."competitor_id" IS NULL
  AND c."deleted_at" IS NULL
  AND c."workspace_id" = ra."workspace_id"
  AND c."platform" = ra."platform"
  AND lower(c."handle") = ra."handle"
  AND NOT EXISTS (SELECT 1 FROM "research_accounts" AS o WHERE o."competitor_id" = c."id");--> statement-breakpoint
-- 2. Every other live competitor gets an active, weekly page, due for its first listing.
INSERT INTO "research_accounts" (
  "workspace_id", "platform", "handle", "display_name", "followers", "posts_count", "source",
  "competitor_id", "notes", "status", "refresh_cadence", "next_refresh_at"
)
SELECT c."workspace_id", c."platform", lower(c."handle"), c."display_name", c."followers_count",
  c."media_count", 'tracked', c."id", c."notes", 'active', 'weekly', now()
FROM "competitors" AS c
WHERE c."deleted_at" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "research_accounts" AS ra WHERE ra."competitor_id" = c."id")
  AND NOT EXISTS (
    SELECT 1 FROM "research_accounts" AS ra
    WHERE ra."workspace_id" = c."workspace_id" AND ra."platform" = c."platform"
      AND ra."handle" = lower(c."handle")
  );--> statement-breakpoint
-- 3. Accounts that only had videos added are suggestions until someone tracks them; accounts the
-- official API read are marked as listed by it.
UPDATE "research_accounts" SET "status" = 'suggested'
WHERE "source" = 'discovered' AND "competitor_id" IS NULL AND "last_listed_at" IS NULL
  AND "status" = 'active';--> statement-breakpoint
UPDATE "research_accounts" SET "list_source" = 'official_api', "last_listed_at" = "last_synced_at"
WHERE "last_synced_at" IS NOT NULL AND "list_source" IS NULL;--> statement-breakpoint
UPDATE "research_accounts" SET "profile_url" = CASE "platform"
    WHEN 'instagram' THEN 'https://www.instagram.com/' || "handle" || '/'
    WHEN 'tiktok' THEN 'https://www.tiktok.com/@' || "handle"
    WHEN 'youtube' THEN 'https://www.youtube.com/@' || "handle"
    WHEN 'facebook' THEN 'https://www.facebook.com/' || "handle"
    WHEN 'threads' THEN 'https://www.threads.net/@' || "handle"
    WHEN 'x' THEN 'https://x.com/' || "handle"
  END
WHERE "profile_url" IS NULL;--> statement-breakpoint
-- 4. The analysed videos of competitor scans, with the platform's id from the link first (as
-- researchExternalIdFromUrl reads it), then the id the scan stored. One row per video.
CREATE TEMPORARY TABLE "research_backfill" AS
SELECT DISTINCT ON (s."workspace_id", c."platform", ext."external_id")
  s."workspace_id", c."platform", ra."id" AS "account_id", ext."external_id", v."url",
  v."caption", v."posted_at", v."views", v."likes", v."comments", v."created_at" AS "captured_at",
  CASE s."source" WHEN 'official_api' THEN 'business_discovery' ELSE 'manual' END AS "source",
  r."analysis", r."media_facts", coalesce(r."analyzed_at", v."created_at") AS "analyzed_at",
  e."body_md"
FROM "competitor_scan_videos" AS v
JOIN "competitor_scans" AS s ON s."id" = v."scan_id"
JOIN "competitors" AS c ON c."id" = s."competitor_id"
JOIN "research_accounts" AS ra ON ra."competitor_id" = c."id"
JOIN "kb_references" AS r ON r."entry_id" = v."entry_id"
JOIN "kb_entries" AS e ON e."id" = v."entry_id"
CROSS JOIN LATERAL (
  SELECT coalesce(
    CASE c."platform"
      WHEN 'instagram' THEN (regexp_match(v."url", '/(?:p|reel|reels|tv)/([A-Za-z0-9_-]+)'))[1]
      WHEN 'facebook' THEN coalesce(
        (regexp_match(v."url", '/reel/([0-9]+)'))[1],
        (regexp_match(v."url", '/videos/(?:[^/?#]+/)?([0-9]+)'))[1],
        (regexp_match(v."url", '[?&]v=([0-9]+)'))[1]
      )
      WHEN 'threads' THEN (regexp_match(v."url", '/post/([A-Za-z0-9_-]+)'))[1]
    END,
    v."external_id"
  ) AS "external_id"
) AS ext
WHERE r."analysis_status" = 'done' AND r."analysis" IS NOT NULL AND ext."external_id" IS NOT NULL
ORDER BY s."workspace_id", c."platform", ext."external_id", coalesce(r."analyzed_at", v."created_at") DESC;--> statement-breakpoint
INSERT INTO "research_videos" (
  "workspace_id", "account_id", "platform", "external_id", "url", "caption", "posted_at", "views",
  "likes", "comments", "source", "hook", "first_seen_at"
)
SELECT b."workspace_id", b."account_id", b."platform", b."external_id", b."url",
  left(b."caption", 2200), b."posted_at", b."views", b."likes", b."comments", b."source",
  left(b."analysis" -> 'hook' ->> 'text', 500), b."captured_at"
FROM "research_backfill" AS b
ON CONFLICT ("workspace_id", "platform", "external_id") DO NOTHING;--> statement-breakpoint
-- 5. Quick intel from the reference analysis and the measured media facts.
INSERT INTO "research_post_intel" (
  "video_id", "workspace_id", "intel_version", "depth", "reviewed", "duration_s", "hook", "beats",
  "pacing", "cta", "summary", "takeaways", "engagement", "cm_version", "created_at", "updated_at"
)
SELECT rv."id", rv."workspace_id", 1, 'quick', false,
  (b."media_facts" ->> 'durationMs')::real / 1000,
  jsonb_build_object(
    'words', left(b."analysis" -> 'hook' ->> 'text', 500),
    'endS', coalesce((b."analysis" -> 'hook' ->> 'timeToHookMs')::real / 1000, 0),
    'visual', NULL, 'onScreenText', NULL,
    'type', left(b."analysis" -> 'hook' ->> 'type', 64),
    'patternKey', NULL
  ),
  coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'label', left(sec ->> 'label', 80),
      'role', NULL,
      'startS', coalesce((sec ->> 'startMs')::real / 1000, 0),
      'endS', coalesce((sec ->> 'endMs')::real / 1000, (sec ->> 'startMs')::real / 1000, 0),
      'summary', left(sec ->> 'summary', 500)
    ) ORDER BY ord)
    FROM jsonb_array_elements(b."analysis" -> 'structure') WITH ORDINALITY AS t(sec, ord)
    WHERE ord <= 30
  ), '[]'::jsonb),
  jsonb_build_object(
    'shots', 0, 'avgShotS', NULL,
    'cutsPerMinute', coalesce(nullif(b."media_facts" -> 'cutsPerMinute', 'null'::jsonb), b."analysis" -> 'pacing' -> 'cutsPerMinute'),
    'wordsPerMinute', coalesce(nullif(b."media_facts" -> 'wordsPerMinute', 'null'::jsonb), b."analysis" -> 'pacing' -> 'wordsPerMinute'),
    'speechShare', NULL
  ),
  CASE WHEN b."analysis" ? 'cta'
    THEN jsonb_build_object('text', left(b."analysis" ->> 'cta', 300), 'type', NULL, 'atS', NULL)
  END,
  nullif(left(b."body_md", 2000), ''),
  coalesce((
    SELECT jsonb_agg(left(t.value, 500) ORDER BY ord)
    FROM jsonb_array_elements_text(b."analysis" -> 'takeaways') WITH ORDINALITY AS t(value, ord)
    WHERE ord <= 10
  ), '[]'::jsonb),
  jsonb_build_object(
    'views', b."views", 'likes', b."likes", 'comments', b."comments", 'shares', NULL, 'saves', NULL,
    'capturedAt', to_char(b."captured_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'ageDays', CASE WHEN b."posted_at" IS NOT NULL
      THEN greatest(0, round(extract(epoch FROM b."captured_at" - b."posted_at") / 86400))
    END
  ),
  'backfill', b."analyzed_at", b."analyzed_at"
FROM "research_backfill" AS b
JOIN "research_videos" AS rv ON rv."workspace_id" = b."workspace_id"
  AND rv."platform" = b."platform" AND rv."external_id" = b."external_id"
ON CONFLICT ("video_id") DO NOTHING;--> statement-breakpoint
UPDATE "research_videos" AS rv SET "extract_status" = 'done',
  "hook" = coalesce(rv."hook", left(i."hook" ->> 'words', 500))
FROM "research_post_intel" AS i
WHERE i."video_id" = rv."id" AND rv."extract_status" = 'none';--> statement-breakpoint
DROP TABLE "research_backfill";
