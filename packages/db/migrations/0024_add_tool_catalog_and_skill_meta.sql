CREATE TABLE "tool_catalogs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"version" text NOT NULL,
	"checksum" char(64) NOT NULL,
	"catalog" jsonb NOT NULL,
	"published_by_user" uuid,
	"published_by_token" uuid,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_catalogs_source_ck" CHECK ("tool_catalogs"."source" in ('content-machine')),
	CONSTRAINT "tool_catalogs_checksum_ck" CHECK ("tool_catalogs"."checksum" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "tool_catalogs_version_ck" CHECK (length("tool_catalogs"."version") between 1 and 64)
);
--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "meta" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tool_catalogs" ADD CONSTRAINT "tool_catalogs_published_by_user_users_id_fk" FOREIGN KEY ("published_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_catalogs" ADD CONSTRAINT "tool_catalogs_published_by_token_api_tokens_id_fk" FOREIGN KEY ("published_by_token") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tool_catalogs_source_uq" ON "tool_catalogs" USING btree ("source");