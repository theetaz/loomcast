ALTER TABLE "studio_artifacts" ADD COLUMN "model" text;--> statement-breakpoint
ALTER TABLE "studio_projects" ADD COLUMN "plan" jsonb;--> statement-breakpoint
ALTER TABLE "studio_runs" ADD COLUMN "model" text;