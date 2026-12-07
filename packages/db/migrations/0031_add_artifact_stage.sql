ALTER TABLE "studio_artifacts" ADD COLUMN "stage" text;--> statement-breakpoint
ALTER TABLE "studio_artifacts" ADD CONSTRAINT "studio_artifacts_stage_ck" CHECK ("studio_artifacts"."stage" is null or "studio_artifacts"."stage" in ('idea', 'research', 'script', 'voice', 'visuals', 'render', 'checks', 'ready', 'scheduled', 'published'));--> statement-breakpoint
-- Backfill (hand-written), the same rule as `deriveArtifactStage` in the contracts: the stage of
-- the artifact's run when it has one, else the stage its role prefix implies, else null.
UPDATE "studio_artifacts" AS a
SET "stage" = r."stage"
FROM "studio_runs" AS r
WHERE a."run_id" = r."id" AND r."stage" IS NOT NULL;--> statement-breakpoint
UPDATE "studio_artifacts"
SET "stage" = CASE
  WHEN "role" ~ '^(analysis|research)(\.|$)' THEN 'research'
  WHEN "role" ~ '^(script|storyboard)(\.|$)' THEN 'script'
  WHEN "role" ~ '^voice(\.|$)' THEN 'voice'
  WHEN "role" ~ '^(visuals|look|still)(\.|$)' THEN 'visuals'
  WHEN "role" ~ '^render(\.|$)' THEN 'render'
  WHEN "role" ~ '^(checks|reelcheck)(\.|$)' THEN 'checks'
END
WHERE "stage" IS NULL;
