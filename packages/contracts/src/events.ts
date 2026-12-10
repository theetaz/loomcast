import { z } from "zod";
import { PostMetricsSchema } from "./analytics/metrics";
import { ArchiveRunSchema } from "./api/archive";
import { AssetSchema } from "./api/assets";
import { ScheduledPostSchema } from "./api/calendar";
import { ChannelSchema } from "./api/channels";
import { ContentItemSchema, ContentVersionSummarySchema } from "./api/content";
import { MessageSchema } from "./api/conversations";
import { DevicesCapacitySchema } from "./api/devices";
import { JobSummarySchema } from "./api/jobs";
import { KbEntrySchema } from "./api/kb";
import { ReviewSchema } from "./api/reviews";
import { ScheduledTaskSchema } from "./api/scheduler";
import { SkillVersionSummarySchema } from "./api/skills";
import { WorkspaceSchema } from "./api/workspaces";
import { IdSchema, TimestampSchema } from "./common";
import { PlatformSchema } from "./enums";
import { ContentProgressSchema } from "./pipeline/progress";
import { ResearchEventSchema } from "./research/events";
import { ResearchIdeaRunSchema } from "./research/ideas";
import { ResearchUsageSchema } from "./research/limits";
import { ResearchPageSchema } from "./research/page";
import { ResearchPostSchema } from "./research/post";
import { ResearchScanSchema } from "./research/scan";
import { ResearchTaskSchema } from "./research/task";
import { StudioProjectSchema } from "./studio/project";
import { StudioRunSchema } from "./studio/run";
import { SkillDraftSummarySchema } from "./studio/skill-draft";
import { StudioStageReviewSchema } from "./studio/stage-review";

/** Server-sent events endpoint. Each event's `data` is one JSON-encoded `LiveEvent`. */
export const LIVE_STREAM_PATH = "/api/stream";

function liveEvent<const T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.object({ type: z.literal(type), payload });
}

export const LiveEventSchema = z.discriminatedUnion("type", [
  /** A stored message: the user's post, or a complete assistant reply. */
  liveEvent("conversation.message.created", z.object({ message: MessageSchema })),
  /** Streaming assistant text. Ephemeral: replaced by the `created` event of the full reply. */
  liveEvent(
    "conversation.message.delta",
    z.object({
      conversationId: IdSchema,
      jobId: IdSchema,
      text: z.string(),
    }),
  ),
  /** Any change of a job's status. */
  liveEvent("job.updated", z.object({ job: JobSummarySchema })),
  /**
   * Progress of a running job, such as a tool use. `kind` names the activity, e.g. the tool.
   * `progress` (0 to 1) is set when the job reports how far it is, such as a render.
   */
  liveEvent(
    "job.activity",
    z.object({
      jobId: IdSchema,
      kind: z.string(),
      summary: z.string(),
      progress: z.number().min(0).max(1).optional(),
    }),
  ),
  liveEvent(
    "device.status",
    z.object({
      deviceId: IdSchema,
      online: z.boolean(),
      lastSeenAt: TimestampSchema.nullable(),
    }),
  ),
  liveEvent("workspace.created", z.object({ workspace: WorkspaceSchema })),
  liveEvent("workspace.updated", z.object({ workspace: WorkspaceSchema })),
  /** Knowledge-base writes from any source: the web app, MCP, a producer session or the hook. */
  liveEvent("kb.entry.created", z.object({ entry: KbEntrySchema })),
  liveEvent("kb.entry.updated", z.object({ entry: KbEntrySchema })),
  liveEvent("kb.entry.deleted", z.object({ entryId: IdSchema, workspaceId: IdSchema })),
  /** Content items: creation, and any change of state, title, target, autopilot or last error. */
  liveEvent("content.item.created", z.object({ item: ContentItemSchema })),
  liveEvent("content.item.updated", z.object({ item: ContentItemSchema })),
  /** A new version of an item, from a job result, an MCP submission or an edit. */
  liveEvent(
    "content.version.created",
    z.object({ workspaceId: IdSchema, version: ContentVersionSummarySchema }),
  ),
  /** An item's production progress was reported (`progress.report`). */
  liveEvent("content.progress.updated", z.object({ progress: ContentProgressSchema })),
  /** An asset was created, finalized or failed verification. */
  liveEvent("asset.updated", z.object({ asset: AssetSchema })),
  liveEvent("review.created", z.object({ workspaceId: IdSchema, review: ReviewSchema })),
  /** A new skill version; skills are global, not tied to a workspace. */
  liveEvent("skill.published", z.object({ skill: SkillVersionSummarySchema })),
  /** A post was created, moved, cancelled or changed status (including publish results). */
  liveEvent("post.updated", z.object({ post: ScheduledPostSchema })),
  /** A new capture of a live post's insights. */
  liveEvent(
    "post.metrics.updated",
    z.object({
      postId: IdSchema,
      itemId: IdSchema,
      workspaceId: IdSchema,
      channelId: IdSchema,
      platform: PlatformSchema,
      metrics: PostMetricsSchema,
    }),
  ),
  /** A channel was added, renamed, switched, connected or changed status. Never has secrets. */
  liveEvent("channel.updated", z.object({ channel: ChannelSchema })),
  /**
   * Studio projects. `studio.project.updated` carries the project as listed; the `changed` events
   * carry ids only and the web app refetches the project. `studio.run.updated` carries the run,
   * because its progress ticks often.
   */
  liveEvent("studio.project.updated", z.object({ project: StudioProjectSchema })),
  liveEvent(
    "studio.source.changed",
    z.object({ workspaceId: IdSchema, studioProjectId: IdSchema }),
  ),
  liveEvent("studio.run.updated", z.object({ run: StudioRunSchema })),
  liveEvent(
    "studio.artifact.changed",
    z.object({ workspaceId: IdSchema, studioProjectId: IdSchema, artifactId: IdSchema }),
  ),
  liveEvent("studio.note.changed", z.object({ workspaceId: IdSchema, studioProjectId: IdSchema })),
  liveEvent(
    "studio.comment.changed",
    z.object({ workspaceId: IdSchema, studioProjectId: IdSchema }),
  ),
  /**
   * A stage review was asked for, asked for again or decided. Carries the review, so a producer
   * waiting in `studio.get_review` hears the decision at once.
   */
  liveEvent(
    "studio.review.updated",
    z.object({ workspaceId: IdSchema, review: StudioStageReviewSchema }),
  ),
  /**
   * The user's devices' slots, load or queue changed: on hello, assign, complete and close. At
   * most one a second; carries the whole picture, as `devices.capacity` answers it.
   */
  liveEvent("devices.capacity.changed", z.object({ capacity: DevicesCapacitySchema })),
  /** A skill draft was created, saved, revised, published or discarded, or its author run ended. */
  liveEvent("skill_draft.updated", z.object({ draft: SkillDraftSummarySchema })),
  /**
   * Research. Pages, posts, tasks and scans carry the whole row; `research.intel.changed` says a
   * post's intel, shots or frames were written or dropped (similarity caches drop it);
   * `research.usage.changed` follows each listing, extraction and frame upload.
   */
  liveEvent("research.page.updated", z.object({ page: ResearchPageSchema })),
  liveEvent("research.post.updated", z.object({ post: ResearchPostSchema })),
  liveEvent("research.task.updated", z.object({ task: ResearchTaskSchema })),
  liveEvent("research.scan.updated", z.object({ scan: ResearchScanSchema })),
  liveEvent("research.intel.changed", z.object({ workspaceId: IdSchema, videoId: IdSchema })),
  /** A day's ideas run changed: collected, ranked, refined or failed; ideas changed status. */
  liveEvent(
    "research.ideas.updated",
    z.object({ workspaceId: IdSchema, day: z.string(), run: ResearchIdeaRunSchema.nullable() }),
  ),
  liveEvent(
    "research.usage.changed",
    z.object({ workspaceId: IdSchema, usage: ResearchUsageSchema }),
  ),
  /** A row was added to the research activity feed. */
  liveEvent("research.event.created", z.object({ event: ResearchEventSchema })),
  /** A new tools catalogue was published; catalogues are global, not tied to a workspace. */
  liveEvent("tools.catalog.published", z.object({ version: z.string() })),
  /** An archive run started, moved a file, or finished. */
  liveEvent("archive.run.updated", z.object({ run: ArchiveRunSchema })),
  /** A scheduled task used up its attempts and moved to the dead-letter list. */
  liveEvent("task.dead", z.object({ task: ScheduledTaskSchema })),
  /** The client missed events it cannot replay and should refetch its data. */
  liveEvent("resync", z.object({})),
]);
export type LiveEvent = z.infer<typeof LiveEventSchema>;
export type LiveEventType = LiveEvent["type"];
export type LiveEventOf<T extends LiveEventType> = Extract<LiveEvent, { type: T }>;

/**
 * Parses the `data` of one server-sent event. Returns `null` for invalid JSON or an unknown event,
 * so an older client ignores event types it does not know yet.
 */
export function parseLiveEvent(data: string): LiveEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  const result = LiveEventSchema.safeParse(value);
  return result.success ? result.data : null;
}
