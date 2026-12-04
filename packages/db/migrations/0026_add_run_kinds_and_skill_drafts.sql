CREATE TYPE "public"."skill_draft_status" AS ENUM('drafting', 'ready', 'failed', 'published', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."studio_run_kind" AS ENUM('tool', 'review', 'skill');--> statement-breakpoint
CREATE TABLE "skill_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"studio_project_id" uuid,
	"name" text NOT NULL,
	"kind" "skill_kind" DEFAULT 'skill' NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" "skill_draft_status" DEFAULT 'drafting' NOT NULL,
	"based_on_skill_id" uuid,
	"based_on_version" integer,
	"source_artifact_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"instruction" text,
	"run_id" uuid,
	"published_version_id" uuid,
	"created_by_user" uuid,
	"created_by_token" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_drafts_name_ck" CHECK ("skill_drafts"."name" ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
	CONSTRAINT "skill_drafts_based_on_ck" CHECK ("skill_drafts"."based_on_version" is null or "skill_drafts"."based_on_version" >= 1),
	CONSTRAINT "skill_drafts_instruction_ck" CHECK ("skill_drafts"."instruction" is null or length("skill_drafts"."instruction") between 1 and 2000),
	CONSTRAINT "skill_drafts_source_artifacts_ck" CHECK (cardinality("skill_drafts"."source_artifact_ids") <= 20)
);
--> statement-breakpoint
DROP INDEX "jobs_queued_created_at_idx";--> statement-breakpoint
DROP INDEX "studio_runs_source_id_idx";--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "priority" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "not_before" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD COLUMN "kind" "studio_run_kind" DEFAULT 'tool' NOT NULL;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD COLUMN "skill" jsonb;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD COLUMN "parent_run_id" uuid;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD COLUMN "retry_of" uuid;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD COLUMN "attempt" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD COLUMN "client_request_id" uuid;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD COLUMN "skill_draft_id" uuid;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_based_on_skill_id_skills_id_fk" FOREIGN KEY ("based_on_skill_id") REFERENCES "public"."skills"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_run_id_studio_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."studio_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_published_version_id_skill_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."skill_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_created_by_user_users_id_fk" FOREIGN KEY ("created_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_created_by_token_api_tokens_id_fk" FOREIGN KEY ("created_by_token") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "skill_drafts_workspace_id_name_uq" ON "skill_drafts" USING btree ("workspace_id",lower("name")) WHERE "skill_drafts"."status" in ('drafting', 'ready', 'failed');--> statement-breakpoint
CREATE INDEX "skill_drafts_workspace_id_status_updated_at_idx" ON "skill_drafts" USING btree ("workspace_id","status","updated_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_parent_run_id_studio_runs_id_fk" FOREIGN KEY ("parent_run_id") REFERENCES "public"."studio_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_retry_of_studio_runs_id_fk" FOREIGN KEY ("retry_of") REFERENCES "public"."studio_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_skill_draft_id_skill_drafts_id_fk" FOREIGN KEY ("skill_draft_id") REFERENCES "public"."skill_drafts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "jobs_queue_idx" ON "jobs" USING btree ("status","priority","created_at","id") WHERE "jobs"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "studio_runs_source_id_tool_status_idx" ON "studio_runs" USING btree ("source_id","tool","status");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_runs_studio_project_id_client_request_id_uq" ON "studio_runs" USING btree ("studio_project_id","client_request_id") WHERE "studio_runs"."client_request_id" is not null;--> statement-breakpoint
CREATE INDEX "studio_runs_parent_run_id_idx" ON "studio_runs" USING btree ("parent_run_id");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_priority_ck" CHECK ("jobs"."priority" between 0 and 100);--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_skill_ck" CHECK (("studio_runs"."kind" = 'skill') = ("studio_runs"."skill" is not null));--> statement-breakpoint
ALTER TABLE "studio_runs" ADD CONSTRAINT "studio_runs_attempt_ck" CHECK ("studio_runs"."attempt" >= 1);