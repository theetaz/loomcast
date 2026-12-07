ALTER TYPE "public"."job_type" ADD VALUE 'research.refine_ideas';--> statement-breakpoint
CREATE TABLE "research_idea_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"day" date NOT NULL,
	"status" text NOT NULL,
	"trigger" text NOT NULL,
	"method" text DEFAULT 'rules' NOT NULL,
	"posts_report" jsonb,
	"reddit_report" jsonb,
	"hackernews_report" jsonb,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"refine_candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"refine_job_id" uuid,
	"refine_note" text,
	"error" text,
	"created_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_idea_runs_status_ck" CHECK ("research_idea_runs"."status" in ('collecting', 'ranked', 'refining', 'done', 'failed')),
	CONSTRAINT "research_idea_runs_trigger_ck" CHECK ("research_idea_runs"."trigger" in ('schedule', 'manual')),
	CONSTRAINT "research_idea_runs_method_ck" CHECK ("research_idea_runs"."method" in ('rules', 'model'))
);
--> statement-breakpoint
CREATE TABLE "research_idea_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"per_day" smallint DEFAULT 5 NOT NULL,
	"window_days" smallint DEFAULT 30 NOT NULL,
	"outlier_min" real DEFAULT 10 NOT NULL,
	"min_pages" smallint DEFAULT 2 NOT NULL,
	"run_hour" smallint DEFAULT 6 NOT NULL,
	"reddit_enabled" boolean DEFAULT true NOT NULL,
	"subreddits" text[] DEFAULT '{science,askscience,engineering,EngineeringPorn,interestingasfuck,todayilearned,space,MilitaryPorn,physics}'::text[] NOT NULL,
	"hackernews_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_idea_settings_ranges_ck" CHECK ("research_idea_settings"."per_day" between 1 and 20 and "research_idea_settings"."window_days" between 7 and 180 and "research_idea_settings"."outlier_min" between 2 and 1000 and "research_idea_settings"."min_pages" between 1 and 20 and "research_idea_settings"."run_hour" between 0 and 23)
);
--> statement-breakpoint
CREATE TABLE "research_ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"day" date NOT NULL,
	"key" text NOT NULL,
	"rank" integer NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"angle" text NOT NULL,
	"score" real NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stats" jsonb NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"niche_terms" text[] DEFAULT '{}'::text[] NOT NULL,
	"terms" text[] DEFAULT '{}'::text[] NOT NULL,
	"method" text DEFAULT 'rules' NOT NULL,
	"first_seen_on" date NOT NULL,
	"days_trending" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"studio_project_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_ideas_type_ck" CHECK ("research_ideas"."type" in ('proven', 'trending', 'both')),
	CONSTRAINT "research_ideas_status_ck" CHECK ("research_ideas"."status" in ('new', 'shortlisted', 'dismissed', 'made')),
	CONSTRAINT "research_ideas_method_ck" CHECK ("research_ideas"."method" in ('rules', 'model')),
	CONSTRAINT "research_ideas_numbers_ck" CHECK ("research_ideas"."rank" >= 1 and "research_ideas"."score" between 0 and 100 and "research_ideas"."days_trending" >= 1)
);
--> statement-breakpoint
ALTER TABLE "research_idea_runs" ADD CONSTRAINT "research_idea_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_idea_runs" ADD CONSTRAINT "research_idea_runs_refine_job_id_jobs_id_fk" FOREIGN KEY ("refine_job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_idea_runs" ADD CONSTRAINT "research_idea_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_idea_settings" ADD CONSTRAINT "research_idea_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_ideas" ADD CONSTRAINT "research_ideas_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_ideas" ADD CONSTRAINT "research_ideas_run_id_research_idea_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."research_idea_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_ideas" ADD CONSTRAINT "research_ideas_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "research_idea_runs_workspace_id_day_uq" ON "research_idea_runs" USING btree ("workspace_id","day");--> statement-breakpoint
CREATE INDEX "research_idea_runs_refine_job_id_idx" ON "research_idea_runs" USING btree ("refine_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "research_ideas_run_id_key_uq" ON "research_ideas" USING btree ("run_id","key");--> statement-breakpoint
CREATE INDEX "research_ideas_workspace_id_day_rank_idx" ON "research_ideas" USING btree ("workspace_id","day" DESC NULLS LAST,"rank");--> statement-breakpoint
CREATE INDEX "research_ideas_workspace_id_key_idx" ON "research_ideas" USING btree ("workspace_id","key");--> statement-breakpoint
CREATE INDEX "research_ideas_studio_project_id_idx" ON "research_ideas" USING btree ("studio_project_id");