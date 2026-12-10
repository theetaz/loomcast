CREATE TABLE "drive_backup_failures" (
	"origin" text PRIMARY KEY NOT NULL,
	"error" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drive_backup_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"origin" text NOT NULL,
	"connection_id" uuid,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"backed_up_at" timestamp with time zone NOT NULL,
	"bytes" bigint NOT NULL,
	"sha256" char(64) NOT NULL,
	"md5" char(32) NOT NULL,
	"drive_file_id" text NOT NULL,
	"drive_path" text NOT NULL,
	"uploaded_at" timestamp with time zone NOT NULL,
	"drive_deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drive_backup_uploads_kind_ck" CHECK ("drive_backup_uploads"."kind" in ('daily', 'weekly')),
	CONSTRAINT "drive_backup_uploads_md5_ck" CHECK ("drive_backup_uploads"."md5" ~ '^[0-9a-f]{32}$'),
	CONSTRAINT "drive_backup_uploads_sha256_ck" CHECK ("drive_backup_uploads"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "drive_backup_uploads_bytes_ck" CHECK ("drive_backup_uploads"."bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "archive_settings" ADD COLUMN "backups_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drive_backup_uploads" ADD CONSTRAINT "drive_backup_uploads_connection_id_drive_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."drive_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "drive_backup_uploads_origin_kind_name_uq" ON "drive_backup_uploads" USING btree ("origin","kind","name");