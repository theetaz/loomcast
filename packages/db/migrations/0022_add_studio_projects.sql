CREATE TYPE "public"."studio_artifact_kind" AS ENUM('document', 'data', 'image', 'audio', 'video', 'file');--> statement-breakpoint
CREATE TYPE "public"."studio_artifact_origin" AS ENUM('run', 'upload', 'agent');--> statement-breakpoint
CREATE TYPE "public"."studio_comment_target" AS ENUM('project', 'source', 'run', 'artifact', 'stage', 'note');--> statement-breakpoint
CREATE TYPE "public"."studio_created_via" AS ENUM('ui', 'mcp', 'producer');--> statement-breakpoint
CREATE TYPE "public"."studio_project_status" AS ENUM('active', 'done', 'archived');--> statement-breakpoint
CREATE TYPE "public"."studio_requested_via" AS ENUM('ui', 'chat', 'mcp');--> statement-breakpoint
CREATE TYPE "public"."studio_run_executor" AS ENUM('agent', 'external');--> statement-breakpoint
CREATE TYPE "public"."studio_run_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."studio_source_kind" AS ENUM('link', 'upload', 'library_item', 'reference');--> statement-breakpoint
ALTER TYPE "public"."asset_kind" ADD VALUE 'studio';--> statement-breakpoint
CREATE TABLE "studio_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"run_id" uuid,
	"source_id" uuid,
	"kind" "studio_artifact_kind" NOT NULL,
	"role" text NOT NULL,
	"title" text NOT NULL,
	"text" text,
	"asset_id" uuid,
	"origin" "studio_artifact_origin" NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by_user" uuid,
	"created_by_token" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_artifacts_content_ck" CHECK (("studio_artifacts"."text" is null) <> ("studio_artifacts"."asset_id" is null)),
	CONSTRAINT "studio_artifacts_role_ck" CHECK (length("studio_artifacts"."role") between 1 and 80),
	CONSTRAINT "studio_artifacts_position_ck" CHECK ("studio_artifacts"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "studio_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_project_id" uuid NOT NULL,
	"target_type" "studio_comment_target" NOT NULL,
	"target_id" text,
	"body" text NOT NULL,
	"author_user" uuid,
	"author_token" uuid,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_comments_target_ck" CHECK (("studio_comments"."target_type" = 'project') = ("studio_comments"."target_id" is null)),
	CONSTRAINT "studio_comments_body_ck" CHECK (length("studio_comments"."body") between 1 and 4000)
);
--> statement-breakpoint
CREATE TABLE "studio_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_project_id" uuid NOT NULL,
	"title" text,
	"body_md" text NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"author_user" uuid,
	"author_token" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_project_items" (
	"studio_project_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_project_items_pk" PRIMARY KEY("studio_project_id","item_id"),
	CONSTRAINT "studio_project_items_position_ck" CHECK ("studio_project_items"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "studio_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"brief" text,
	"status" "studio_project_status" DEFAULT 'active' NOT NULL,
	"pipeline" jsonb NOT NULL,
	"recipe" jsonb,
	"series_id" uuid,
	"local_path" text,
	"conversation_id" uuid,
	"created_via" "studio_created_via" NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "studio_projects_title_ck" CHECK (length("studio_projects"."title") between 1 and 200),
	CONSTRAINT "studio_projects_archived_ck" CHECK (("studio_projects"."status" = 'archived') = ("studio_projects"."archived_at" is not null)),
	CONSTRAINT "studio_projects_pipeline_ck" CHECK (jsonb_typeof("studio_projects"."pipeline") = 'array')
);
--> statement-breakpoint
CREATE TABLE "studio_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"source_id" uuid,
	"stage" text,
	"tool" text NOT NULL,
	"args" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"executor" "studio_run_executor" NOT NULL,
	"status" "studio_run_status" DEFAULT 'queued' NOT NULL,
	"progress" jsonb,
	"summary" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" jsonb,
	"job_id" uuid,
	"device_id" uuid,
	"requested_via" "studio_requested_via" NOT NULL,
	"conversation_id" uuid,
	"requested_by_user" uuid,
	"requested_by_token" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "studio_runs_stage_ck" CHECK ("studio_runs"."stage" is null or "studio_runs"."stage" in ('idea', 'research', 'script', 'voice', 'visuals', 'render', 'checks', 'ready', 'scheduled', 'published')),
	CONSTRAINT "studio_runs_tool_ck" CHECK (length("studio_runs"."tool") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "studio_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "studio_source_kind" NOT NULL,
	"url" text,
	"platform" "reference_platform",
	"asset_id" uuid,
	"item_id" uuid,
	"kb_entry_id" uuid,
	"title" text NOT NULL,
	"note" text,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_sources_kind_ck" CHECK (case "studio_sources"."kind"
        when 'link' then "studio_sources"."url" is not null and num_nonnulls("studio_sources"."asset_id", "studio_sources"."item_id", "studio_sources"."kb_entry_id") = 0
        when 'upload' then "studio_sources"."asset_id" is not null and num_nonnulls("studio_sources"."url", "studio_sources"."item_id", "studio_sources"."kb_entry_id") = 0
        when 'library_item' then "studio_sources"."item_id" is not null and num_nonnulls("studio_sources"."url", "studio_sources"."asset_id", "studio_sources"."kb_entry_id") = 0
        when 'reference' then "studio_sources"."kb_entry_id" is not null and num_nonnulls("studio_sources"."url", "studio_sources"."asset_id", "studio_sources"."item_id") = 0
      end)
);
--> statement-breakpoint
ALTER TABLE "studio_artifacts" ADD CONSTRAINT "studio_artifacts_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_artifacts" ADD CONSTRAINT "studio_artifacts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_artifacts" ADD CONSTRAINT "studio_artifacts_run_id_studio_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."studio_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_artifacts" ADD CONSTRAINT "studio_artifacts_source_id_studio_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."studio_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_artifacts" ADD CONSTRAINT "studio_artifacts_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_artifacts" ADD CONSTRAINT "studio_artifacts_created_by_user_users_id_fk" FOREIGN KEY ("created_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_artifacts" ADD CONSTRAINT "studio_artifacts_created_by_token_api_tokens_id_fk" FOREIGN KEY ("created_by_token") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_comments" ADD CONSTRAINT "studio_comments_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_comments" ADD CONSTRAINT "studio_comments_author_user_users_id_fk" FOREIGN KEY ("author_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_comments" ADD CONSTRAINT "studio_comments_author_token_api_tokens_id_fk" FOREIGN KEY ("author_token") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_comments" ADD CONSTRAINT "studio_comments_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_notes" ADD CONSTRAINT "studio_notes_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_notes" ADD CONSTRAINT "studio_notes_author_user_users_id_fk" FOREIGN KEY ("author_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_notes" ADD CONSTRAINT "studio_notes_author_token_api_tokens_id_fk" FOREIGN KEY ("author_token") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_project_items" ADD CONSTRAINT "studio_project_items_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_project_items" ADD CONSTRAINT "studio_project_items_item_id_content_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_projects" ADD CONSTRAINT "studio_projects_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_projects" ADD CONSTRAINT "studio_projects_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_projects" ADD CONSTRAINT "studio_projects_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_projects" ADD CONSTRAINT "studio_projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_source_id_studio_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."studio_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_requested_by_user_users_id_fk" FOREIGN KEY ("requested_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_requested_by_token_api_tokens_id_fk" FOREIGN KEY ("requested_by_token") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_sources" ADD CONSTRAINT "studio_sources_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_sources" ADD CONSTRAINT "studio_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_sources" ADD CONSTRAINT "studio_sources_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_sources" ADD CONSTRAINT "studio_sources_item_id_content_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_sources" ADD CONSTRAINT "studio_sources_kb_entry_id_kb_entries_id_fk" FOREIGN KEY ("kb_entry_id") REFERENCES "public"."kb_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_sources" ADD CONSTRAINT "studio_sources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "studio_artifacts_studio_project_id_created_at_idx" ON "studio_artifacts" USING btree ("studio_project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_artifacts_run_id_role_position_uq" ON "studio_artifacts" USING btree ("run_id","role","position");--> statement-breakpoint
CREATE INDEX "studio_artifacts_asset_id_idx" ON "studio_artifacts" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "studio_artifacts_source_id_idx" ON "studio_artifacts" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "studio_comments_studio_project_id_created_at_idx" ON "studio_comments" USING btree ("studio_project_id","created_at");--> statement-breakpoint
CREATE INDEX "studio_notes_studio_project_id_created_at_idx" ON "studio_notes" USING btree ("studio_project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_project_items_item_id_uq" ON "studio_project_items" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "studio_projects_workspace_id_status_updated_at_idx" ON "studio_projects" USING btree ("workspace_id","status","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "studio_projects_workspace_id_local_path_uq" ON "studio_projects" USING btree ("workspace_id","local_path") WHERE "studio_projects"."local_path" is not null;--> statement-breakpoint
CREATE INDEX "studio_runs_studio_project_id_created_at_idx" ON "studio_runs" USING btree ("studio_project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "studio_runs_job_id_uq" ON "studio_runs" USING btree ("job_id") WHERE "studio_runs"."job_id" is not null;--> statement-breakpoint
CREATE INDEX "studio_runs_source_id_idx" ON "studio_runs" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "studio_sources_studio_project_id_created_at_idx" ON "studio_sources" USING btree ("studio_project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_sources_studio_project_id_url_uq" ON "studio_sources" USING btree ("studio_project_id","url");--> statement-breakpoint
CREATE INDEX "studio_sources_asset_id_idx" ON "studio_sources" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "studio_sources_item_id_idx" ON "studio_sources" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "studio_sources_kb_entry_id_idx" ON "studio_sources" USING btree ("kb_entry_id");