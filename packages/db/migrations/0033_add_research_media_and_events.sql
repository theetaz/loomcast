ALTER TYPE "public"."asset_kind" ADD VALUE 'research_media';--> statement-breakpoint
CREATE TABLE "research_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"account_id" uuid,
	"video_id" uuid,
	"task_id" uuid,
	"device_id" uuid,
	"actor_id" uuid,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_events_kind_ck" CHECK (char_length("research_events"."kind") between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "research_accounts" DROP CONSTRAINT "research_accounts_source_ck";--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "avatar_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "avatar_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD COLUMN "added_by" uuid;--> statement-breakpoint
ALTER TABLE "research_settings" ADD COLUMN "metrics_refresh_minutes" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "research_settings" ADD COLUMN "metrics_window_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "research_tasks" ADD COLUMN "purpose" text;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "thumbnail_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "thumbnail_source_url" text;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "thumbnail_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "thumbnail_attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "thumbnail_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "research_videos" ADD COLUMN "metrics_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "research_events" ADD CONSTRAINT "research_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_events" ADD CONSTRAINT "research_events_account_id_research_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."research_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_events" ADD CONSTRAINT "research_events_video_id_research_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."research_videos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_events" ADD CONSTRAINT "research_events_task_id_research_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."research_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_events" ADD CONSTRAINT "research_events_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_events" ADD CONSTRAINT "research_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_events_workspace_id_at_idx" ON "research_events" USING btree ("workspace_id","at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "research_events_workspace_id_kind_at_idx" ON "research_events" USING btree ("workspace_id","kind","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "research_events_account_id_idx" ON "research_events" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "research_events_video_id_idx" ON "research_events" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "research_events_task_id_idx" ON "research_events" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "research_events_device_id_idx" ON "research_events" USING btree ("device_id");--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_avatar_asset_id_assets_id_fk" FOREIGN KEY ("avatar_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_videos" ADD CONSTRAINT "research_videos_thumbnail_asset_id_assets_id_fk" FOREIGN KEY ("thumbnail_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_accounts_avatar_asset_id_idx" ON "research_accounts" USING btree ("avatar_asset_id");--> statement-breakpoint
CREATE INDEX "research_videos_thumbnail_asset_id_idx" ON "research_videos" USING btree ("thumbnail_asset_id");--> statement-breakpoint
CREATE INDEX "research_videos_thumbnail_pending_idx" ON "research_videos" USING btree ("workspace_id","thumbnail_checked_at") WHERE "research_videos"."thumbnail_status" = 'pending';--> statement-breakpoint
ALTER TABLE "research_accounts" ADD CONSTRAINT "research_accounts_source_ck" CHECK ("research_accounts"."source" in ('tracked', 'discovered', 'manual', 'imported', 'studio', 'competitor', 'ideas'));--> statement-breakpoint
ALTER TABLE "research_settings" ADD CONSTRAINT "research_settings_metrics_ck" CHECK (("research_settings"."metrics_refresh_minutes" = 0 or "research_settings"."metrics_refresh_minutes" between 15 and 1440) and "research_settings"."metrics_window_days" between 1 and 90);--> statement-breakpoint
ALTER TABLE "research_videos" ADD CONSTRAINT "research_videos_thumbnail_status_ck" CHECK ("research_videos"."thumbnail_status" in ('pending', 'stored', 'failed', 'unavailable'));--> statement-breakpoint
-- How pages entered research: the competitors Research replaced, and suggestions a studio analysis made.
UPDATE "research_accounts" SET "source" = 'competitor' WHERE "competitor_id" IS NOT NULL AND "source" = 'tracked';--> statement-breakpoint
UPDATE "research_accounts" AS a SET "source" = 'studio' WHERE a."source" = 'discovered' AND EXISTS (SELECT 1 FROM "research_videos" v JOIN "research_post_intel" i ON i."video_id" = v."id" WHERE v."account_id" = a."id" AND i."studio_run_id" IS NOT NULL);--> statement-breakpoint
-- Kinds older rows never had, where the link says it.
UPDATE "research_videos" SET "kind" = CASE
  WHEN "platform" = 'instagram' AND "url" ~ '/(reel|reels|tv)/' THEN 'reel'
  WHEN "platform" = 'youtube' AND "url" ~ '/shorts/' THEN 'short'
  WHEN "platform" = 'youtube' AND "url" ~ '([?&]v=|youtu\.be/)' THEN 'video'
  WHEN "platform" = 'tiktok' AND "url" ~ '/video/' THEN 'video'
  WHEN "platform" = 'facebook' AND "url" ~ '/reel/' THEN 'reel'
  ELSE NULL END
WHERE "kind" IS NULL AND "url" IS NOT NULL;--> statement-breakpoint
-- When the numbers were last read: the newest snapshot, else when the post was first seen.
UPDATE "research_videos" AS v SET "metrics_at" = coalesce((SELECT max(s."captured_at") FROM "research_video_snapshots" s WHERE s."video_id" = v."id"), v."first_seen_at");--> statement-breakpoint
-- Text posts have no picture; every other post's thumbnail is fetched by the `research.media` backfill.
UPDATE "research_videos" SET "thumbnail_status" = 'unavailable' WHERE "kind" = 'text';
