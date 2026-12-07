import { RESEARCH_TASK_RETENTION_DAYS } from "@loomcast/contracts";
import { researchEvents, researchTasks } from "@loomcast/db";
import { and, inArray, lt, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";

const DAY_MS = 24 * 60 * 60_000;

/** Activity feed events are kept this many days. */
export const RESEARCH_EVENT_RETENTION_DAYS = 180;

/** Post snapshots are kept at every change for this many days after posting. */
export const SNAPSHOTS_EVERY_CHANGE_DAYS = 30;
/** Then one a week until this many days after posting, then one a month. */
export const SNAPSHOTS_WEEKLY_DAYS = 365;

/** What one thinning removed. */
export interface Thinned {
  snapshots: number;
  tasks: number;
  events: number;
}

/**
 * `research.thin_snapshots` (weekly; spec 7c). Post snapshots are kept at every change for 30
 * days after the post went up (its listing time when the date is unknown), then the newest of
 * each week, then after a year the newest of each month; a post's newest snapshot is always kept.
 * Research tasks that ended more than 90 days ago are deleted (their scans keep their counts), and
 * activity feed events older than 180 days.
 */
export async function thinResearch(executor: Executor, now: Date): Promise<Thinned> {
  const snapshots = await executor.execute<{ id: number }>(sql`
    with aged as (
      select s.id, s.video_id, s.captured_at,
        case
          when s.captured_at - coalesce(v.posted_at, v.first_seen_at)
            <= make_interval(days => ${SNAPSHOTS_EVERY_CHANGE_DAYS}) then null
          when s.captured_at - coalesce(v.posted_at, v.first_seen_at)
            <= make_interval(days => ${SNAPSHOTS_WEEKLY_DAYS})
            then 'week ' || to_char(date_trunc('week', s.captured_at at time zone 'UTC'), 'YYYY-MM-DD')
          else 'month ' || to_char(date_trunc('month', s.captured_at at time zone 'UTC'), 'YYYY-MM')
        end as bucket
      from research_video_snapshots s
      join research_videos v on v.id = s.video_id
    ),
    ranked as (
      select id, bucket,
        row_number() over (partition by video_id, bucket order by captured_at desc, id desc) as in_bucket,
        row_number() over (partition by video_id order by captured_at desc, id desc) as newest
      from aged
    )
    delete from research_video_snapshots
    where id in (
      select id from ranked where bucket is not null and in_bucket > 1 and newest > 1
    )
    returning id
  `);
  const cutoff = new Date(now.getTime() - RESEARCH_TASK_RETENTION_DAYS * DAY_MS);
  const tasks = await executor
    .delete(researchTasks)
    .where(
      and(
        inArray(researchTasks.status, ["succeeded", "failed", "cancelled"]),
        lt(sql`coalesce(${researchTasks.finishedAt}, ${researchTasks.createdAt})`, cutoff),
      ),
    )
    .returning({ id: researchTasks.id });
  const events = await executor
    .delete(researchEvents)
    .where(lt(researchEvents.at, new Date(now.getTime() - RESEARCH_EVENT_RETENTION_DAYS * DAY_MS)))
    .returning({ id: researchEvents.id });
  return { snapshots: snapshots.rows.length, tasks: tasks.length, events: events.length };
}
