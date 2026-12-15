-- Older publishers retained the scheduling flag when a later channel or server
-- override simulated the send. Require both the completed attempt and its link.
UPDATE scheduled_posts AS p
SET dry_run = true, updated_at = now()
FROM publish_attempts AS a
WHERE p.id = a.post_id
  AND a.attempt = p.attempts
  AND a.dry_run AND a.finished_at IS NOT NULL AND a.error IS NULL
  AND p.status = 'published' AND NOT p.dry_run
  AND p.external_id IS NULL
  AND p.permalink = 'dryrun://' || a.adapter::text || '/' || p.id::text;
