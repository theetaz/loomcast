CREATE TYPE "public"."studio_review_state" AS ENUM('requested', 'approved', 'changes_requested');--> statement-breakpoint
CREATE TABLE "studio_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_project_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"round" integer NOT NULL,
	"state" "studio_review_state" DEFAULT 'requested' NOT NULL,
	"summary" text NOT NULL,
	"artifact_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"requested_by_user" uuid,
	"requested_by_token" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_reviews_stage_ck" CHECK ("studio_reviews"."stage" in ('idea', 'research', 'script', 'voice', 'visuals', 'render', 'checks', 'ready', 'scheduled', 'published')),
	CONSTRAINT "studio_reviews_round_ck" CHECK ("studio_reviews"."round" >= 1),
	CONSTRAINT "studio_reviews_summary_ck" CHECK (length("studio_reviews"."summary") between 1 and 20000),
	CONSTRAINT "studio_reviews_artifact_ids_ck" CHECK (cardinality("studio_reviews"."artifact_ids") <= 50),
	CONSTRAINT "studio_reviews_decided_ck" CHECK (("studio_reviews"."state" = 'requested') = ("studio_reviews"."decided_at" is null)),
	CONSTRAINT "studio_reviews_note_ck" CHECK (("studio_reviews"."state" <> 'changes_requested' or "studio_reviews"."decision_note" is not null) and ("studio_reviews"."decision_note" is null or length("studio_reviews"."decision_note") between 1 and 4000))
);
--> statement-breakpoint
ALTER TABLE "studio_reviews" ADD CONSTRAINT "studio_reviews_studio_project_id_studio_projects_id_fk" FOREIGN KEY ("studio_project_id") REFERENCES "public"."studio_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_reviews" ADD CONSTRAINT "studio_reviews_requested_by_user_users_id_fk" FOREIGN KEY ("requested_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_reviews" ADD CONSTRAINT "studio_reviews_requested_by_token_api_tokens_id_fk" FOREIGN KEY ("requested_by_token") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_reviews" ADD CONSTRAINT "studio_reviews_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "studio_reviews_studio_project_id_stage_round_uq" ON "studio_reviews" USING btree ("studio_project_id","stage","round");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_reviews_studio_project_id_stage_open_uq" ON "studio_reviews" USING btree ("studio_project_id","stage") WHERE "studio_reviews"."state" = 'requested';