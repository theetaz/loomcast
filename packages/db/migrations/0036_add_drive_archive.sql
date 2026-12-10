CREATE TABLE "archive_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mode" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"scanned" integer DEFAULT 0 NOT NULL,
	"archived" integer DEFAULT 0 NOT NULL,
	"bytes_freed" bigint DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"progress" jsonb,
	"asset_ids" uuid[],
	"started_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "archive_runs_mode_ck" CHECK ("archive_runs"."mode" in ('dry_run', 'live')),
	CONSTRAINT "archive_runs_trigger_ck" CHECK ("archive_runs"."trigger" in ('schedule', 'manual')),
	CONSTRAINT "archive_runs_status_ck" CHECK ("archive_runs"."status" in ('running', 'finished', 'failed', 'skipped')),
	CONSTRAINT "archive_runs_counts_ck" CHECK ("archive_runs"."scanned" >= 0 and "archive_runs"."archived" >= 0 and "archive_runs"."bytes_freed" >= 0 and "archive_runs"."skipped" >= 0 and "archive_runs"."error_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "archive_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"after_days" integer DEFAULT 30 NOT NULL,
	"min_bytes" bigint DEFAULT 1000000 NOT NULL,
	"run_hour_utc" smallint DEFAULT 3 NOT NULL,
	"max_gb_per_run" smallint DEFAULT 5 NOT NULL,
	"public_copy_ttl_days" smallint DEFAULT 14 NOT NULL,
	"workspace_ids" uuid[],
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "archive_settings_singleton_ck" CHECK ("archive_settings"."id" = 1),
	CONSTRAINT "archive_settings_ranges_ck" CHECK ("archive_settings"."after_days" between 1 and 3650 and "archive_settings"."min_bytes" between 0 and 10000000000 and "archive_settings"."run_hour_utc" between 0 and 23 and "archive_settings"."max_gb_per_run" between 1 and 100 and "archive_settings"."public_copy_ttl_days" between 1 and 365),
	CONSTRAINT "archive_settings_workspace_ids_ck" CHECK ("archive_settings"."workspace_ids" is null or cardinality("archive_settings"."workspace_ids") >= 1)
);
--> statement-breakpoint
CREATE TABLE "asset_archives" (
	"asset_id" uuid PRIMARY KEY NOT NULL,
	"connection_id" uuid,
	"origin" text NOT NULL,
	"drive_file_id" text NOT NULL,
	"drive_path" text NOT NULL,
	"md5" char(32) NOT NULL,
	"bytes" bigint NOT NULL,
	"thumbnail_asset_id" uuid,
	"archived_at" timestamp with time zone NOT NULL,
	"archived_by_run" uuid,
	"restored_at" timestamp with time zone,
	"discarded_at" timestamp with time zone,
	"drive_deleted_at" timestamp with time zone,
	"restore_status" text,
	"restore_bytes_done" bigint,
	"restore_error" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_archives_md5_ck" CHECK ("asset_archives"."md5" ~ '^[0-9a-f]{32}$'),
	CONSTRAINT "asset_archives_bytes_ck" CHECK ("asset_archives"."bytes" >= 0),
	CONSTRAINT "asset_archives_restore_status_ck" CHECK ("asset_archives"."restore_status" is null or "asset_archives"."restore_status" in ('queued', 'running', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "drive_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"origin" text NOT NULL,
	"account_id" text NOT NULL,
	"account_email" text NOT NULL,
	"account_name" text,
	"root_folder_id" text NOT NULL,
	"root_folder_path" text NOT NULL,
	"secret_ciphertext" "bytea",
	"secret_nonce" "bytea",
	"key_version" integer,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"connected_by_user" uuid,
	"connected_at" timestamp with time zone NOT NULL,
	"last_ok_at" timestamp with time zone,
	"last_error" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drive_connections_status_ck" CHECK ("drive_connections"."status" in ('active', 'error', 'disconnected')),
	CONSTRAINT "drive_connections_secret_ck" CHECK (num_nulls("drive_connections"."secret_ciphertext", "drive_connections"."secret_nonce", "drive_connections"."key_version") in (0, 3)),
	CONSTRAINT "drive_connections_secret_status_ck" CHECK (("drive_connections"."status" = 'disconnected') = ("drive_connections"."secret_ciphertext" is null)),
	CONSTRAINT "drive_connections_secret_nonce_ck" CHECK (octet_length("drive_connections"."secret_nonce") = 12),
	CONSTRAINT "drive_connections_secret_ciphertext_ck" CHECK (octet_length("drive_connections"."secret_ciphertext") > 16),
	CONSTRAINT "drive_connections_key_version_ck" CHECK ("drive_connections"."key_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "drive_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"path" text NOT NULL,
	"folder_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drive_oauth_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state_hash" text NOT NULL,
	"user_id" uuid NOT NULL,
	"origin" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"pkce_ciphertext" "bytea",
	"pkce_nonce" "bytea",
	"key_version" integer,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drive_oauth_states_state_hash_ck" CHECK ("drive_oauth_states"."state_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "drive_oauth_states_pkce_ck" CHECK (num_nulls("drive_oauth_states"."pkce_ciphertext", "drive_oauth_states"."pkce_nonce", "drive_oauth_states"."key_version") in (0, 3)),
	CONSTRAINT "drive_oauth_states_pkce_nonce_ck" CHECK (octet_length("drive_oauth_states"."pkce_nonce") = 12),
	CONSTRAINT "drive_oauth_states_pkce_ciphertext_ck" CHECK (octet_length("drive_oauth_states"."pkce_ciphertext") > 16),
	CONSTRAINT "drive_oauth_states_key_version_ck" CHECK ("drive_oauth_states"."key_version" >= 1),
	CONSTRAINT "drive_oauth_states_pkce_used_ck" CHECK ("drive_oauth_states"."used_at" is null or "drive_oauth_states"."pkce_ciphertext" is null),
	CONSTRAINT "drive_oauth_states_expires_at_ck" CHECK ("drive_oauth_states"."expires_at" > "drive_oauth_states"."created_at")
);
--> statement-breakpoint
ALTER TABLE "archive_runs" ADD CONSTRAINT "archive_runs_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_settings" ADD CONSTRAINT "archive_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_archives" ADD CONSTRAINT "asset_archives_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_archives" ADD CONSTRAINT "asset_archives_connection_id_drive_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."drive_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_archives" ADD CONSTRAINT "asset_archives_thumbnail_asset_id_assets_id_fk" FOREIGN KEY ("thumbnail_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_archives" ADD CONSTRAINT "asset_archives_archived_by_run_archive_runs_id_fk" FOREIGN KEY ("archived_by_run") REFERENCES "public"."archive_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_connections" ADD CONSTRAINT "drive_connections_connected_by_user_users_id_fk" FOREIGN KEY ("connected_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_folders" ADD CONSTRAINT "drive_folders_connection_id_drive_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."drive_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_oauth_states" ADD CONSTRAINT "drive_oauth_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "archive_runs_started_at_idx" ON "archive_runs" USING btree ("started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "archive_runs_running_uq" ON "archive_runs" USING btree ("status") WHERE "archive_runs"."status" = 'running';--> statement-breakpoint
CREATE INDEX "asset_archives_drive_file_id_idx" ON "asset_archives" USING btree ("drive_file_id");--> statement-breakpoint
CREATE INDEX "asset_archives_connection_id_idx" ON "asset_archives" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "drive_connections_origin_uq" ON "drive_connections" USING btree ("origin");--> statement-breakpoint
CREATE UNIQUE INDEX "drive_folders_connection_id_path_uq" ON "drive_folders" USING btree ("connection_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX "drive_oauth_states_state_hash_uq" ON "drive_oauth_states" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "drive_oauth_states_expires_at_idx" ON "drive_oauth_states" USING btree ("expires_at");