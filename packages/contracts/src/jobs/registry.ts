import { z } from "zod";
import {
  isPlainText,
  KB_LIKED_REASON_MAX_LENGTH,
  ReferenceUrlSchema,
  TranscriptSchema,
} from "../api/kb";
import { REVIEW_COMMENT_MAX_LENGTH } from "../api/reviews";
import {
  IdSchema,
  JsonObjectSchema,
  MAX_ASSISTANT_TEXT_LENGTH,
  MessageTextSchema,
} from "../common";
import { JOB_TYPES, type JobType, type McpTokenScope, ReferencePlatformSchema } from "../enums";
import { MAX_ANALYSIS_SUMMARY_LENGTH, ReferenceAnalysisSchema } from "../kb/analysis";
import {
  COMPETITOR_REPORT_LIMITS,
  CompetitorInsightsSchema,
  CompetitorVideoMetricsSchema,
} from "../kb/competitor";
import {
  MAX_TIMELINE_MS,
  ScriptSchema,
  StoryboardSchema,
  VoiceAlignmentSchema,
} from "../pipeline/artifacts";
import {
  FormatRulesSchema,
  VOICE_SPEED_MAX,
  VOICE_SPEED_MIN,
  VoiceIdSchema,
} from "../pipeline/format-rules";
import { ProgressStepKeySchema } from "../pipeline/progress";
import { SkillNameSchema, SkillVersionNumberSchema } from "../pipeline/skills";
import {
  RESEARCH_IDEA_LIMITS,
  RefinedIdeaSchema,
  ResearchIdeaCandidateSchema,
} from "../research/ideas";
import { ResearchPlatformSchema } from "../research/research";
import {
  parseResearchToolArgs,
  ResearchRunTargetSchema,
  ResearchToolSchema,
  researchToolRegistry,
} from "../research/tools";
import { ChatModelIdSchema } from "../studio/chat-models";
import { STUDIO_LIMITS } from "../studio/limits";
import { StudioRunWarningSchema } from "../studio/run";
import { checkToolArgs, RUNNABLE_TOOLS, toolRegistry } from "../studio/tools";
import { COMPETITOR_HANDLE_RE, isPublicVideoUrl } from "../util/competitor-url";
import { StudioSourceUrlSchema } from "../util/source-url";
import { utf8ByteLength } from "../util/utf8";
import type { ConcurrencyClass } from "./concurrency";
import type { JobEventKind } from "./durable-events";

/**
 * MCP access of a job's producer session. For `read` and `read_write` the server mints a job token
 * (`lc_job_…`) with the matching scopes, bound to the job's workspace, and sends it in `job.assign`
 * as `credentials.mcp`. For `none` no token is minted and `credentials` is left out.
 */
export const MCP_ACCESS_LEVELS = ["none", "read", "read_write"] as const;
export const McpAccessSchema = z.enum(MCP_ACCESS_LEVELS);
export type McpAccess = (typeof MCP_ACCESS_LEVELS)[number];

/** The scopes a job token carries for each access level. */
export const MCP_ACCESS_SCOPES = {
  none: [],
  read: ["mcp:read"],
  read_write: ["mcp:read", "mcp:write"],
} as const satisfies Record<McpAccess, readonly McpTokenScope[]>;

/** What happens when a running job's lease expires. */
export type LeaseExpiryPolicy = "requeue" | "fail";

export interface JobDefinition {
  /** Validated by the server before the job is inserted and by the agent before it runs. */
  readonly payload: z.ZodType;
  /** Validated by the server when the agent sends `job.complete`. */
  readonly result: z.ZodType;
  /** Durable event kinds the handler may emit. */
  readonly durableEventKinds: readonly JobEventKind[];
  /** The agent aborts the handler after this long. */
  readonly timeoutMs: number;
  readonly retry: {
    /** Total attempts, including the first. */
    readonly maxAttempts: number;
    /**
     * `requeue`: queue the job again while `attempt < maxAttempts` (idempotent jobs only).
     * `fail`: fail it with `{code: "interrupted", retryable: true}` and let the user retry.
     */
    readonly onLeaseExpiry: LeaseExpiryPolicy;
  };
  readonly concurrencyClass: ConcurrencyClass;
  /** Whether the job's producer session may call the MCP server, and with which scopes. */
  readonly mcpAccess: McpAccess;
}

export const SystemPingPayloadSchema = z.object({});
export type SystemPingPayload = z.infer<typeof SystemPingPayloadSchema>;

export const SystemPingResultSchema = z.object({
  agentVersion: z.string().min(1).max(64),
  runtime: z.object({
    node: z.string().min(1).max(64),
    platform: z.string().min(1).max(64),
  }),
  producerAvailable: z.boolean(),
});
export type SystemPingResult = z.infer<typeof SystemPingResultSchema>;

/**
 * One chat turn. `producerSessionId` resumes the conversation's producer session; without it the
 * agent starts a new session. `contentItemId` is set in an item's own conversation.
 */
export const ProducerChatPayloadSchema = z.object({
  conversationId: IdSchema,
  workspaceId: IdSchema,
  messageId: IdSchema,
  text: MessageTextSchema,
  producerSessionId: z.string().min(1).max(200).optional(),
  contentItemId: IdSchema.optional(),
  /**
   * The studio project whose conversation this is (`studio_projects.conversation_id`), so the
   * session knows which project the person is working in. Absent (or null) for any other
   * conversation; agents built before it ignore it.
   */
  studioProjectId: IdSchema.nullable().optional(),
  /**
   * In a project's conversation, the pipeline stage the person was looking at when they wrote,
   * such as `research`. Absent when none was selected; agents built before it ignore it.
   */
  stage: ProgressStepKeySchema.optional(),
  /**
   * In a project's conversation, what the studio agent needs to set the session up: the title,
   * the project's folder relative to the Content Machine workspace (`localPath`) and the skill
   * that drives it (the selected stage's skill, else the project's recipe). Agents built before
   * it ignore it.
   */
  studioProject: z
    .object({
      title: z.string().min(1).max(200),
      localPath: z.string().min(1).max(1_000).nullable(),
      skill: SkillNameSchema.nullable(),
    })
    .optional(),
  /**
   * The model the owner chose for the whole turn (a `CHAT_MODELS` id), from the menu beside the
   * chat box or `--model`. Absent: the Mac's default, and the lead may delegate steps to others.
   * Agents built before it ignore it.
   */
  model: ChatModelIdSchema.optional(),
});
export type ProducerChatPayload = z.infer<typeof ProducerChatPayloadSchema>;

/** `sdkSessionId` is stored on the conversation and sent back as `producerSessionId` next turn. */
export const ProducerChatResultSchema = z.object({
  sdkSessionId: z.string().min(1).max(200),
  finalText: z.string().max(MAX_ASSISTANT_TEXT_LENGTH),
  numTurns: z.number().int().min(0),
  durationMs: z.number().min(0),
});
export type ProducerChatResult = z.infer<typeof ProducerChatResultSchema>;

/**
 * Analyses a saved reference from one source, in this order: its transcript, media the user
 * uploaded (`mediaAssetId`, a `reference_media` asset), or the public video at `url`
 * (`fetchPublicVideo`, competitor research only). The agent transcribes media first. The
 * transcript is untrusted text supplied by the user. The reference URL is fetched only with
 * `fetchPublicVideo`, only by the agent's downloader (never by a producer session), and only when
 * it is a public video link of the platform (`isPublicVideoUrl`). The server stores the result on
 * the reference.
 */
export const KbAnalyzeReferencePayloadSchema = z
  .object({
    workspaceId: IdSchema,
    entryId: IdSchema,
    url: ReferenceUrlSchema,
    platform: ReferencePlatformSchema,
    transcript: TranscriptSchema.optional(),
    mediaAssetId: IdSchema.optional(),
    fetchPublicVideo: z.literal(true).optional(),
    likedReason: z.string().max(KB_LIKED_REASON_MAX_LENGTH).optional(),
  })
  .refine(
    (payload) =>
      payload.transcript !== undefined ||
      payload.mediaAssetId !== undefined ||
      payload.fetchPublicVideo === true,
    { message: "Provide a transcript, uploaded media or a public video", path: ["transcript"] },
  )
  .refine(
    (payload) =>
      payload.fetchPublicVideo !== true ||
      ((payload.platform === "instagram" ||
        payload.platform === "facebook" ||
        payload.platform === "threads") &&
        isPublicVideoUrl(payload.url, payload.platform)),
    { message: "Only a public video link of the platform can be fetched", path: ["url"] },
  );
export type KbAnalyzeReferencePayload = z.infer<typeof KbAnalyzeReferencePayloadSchema>;

/** What the agent measured on downloaded or uploaded media, not what a session guessed. */
export const ReferenceMediaFactsSchema = z.object({
  durationMs: z.number().int().min(0).max(MAX_TIMELINE_MS),
  /** Shot changes per minute from the scene detector. */
  cutsPerMinute: z.number().min(0).max(600).nullable(),
  /** Spoken words per minute of the transcript over the duration. */
  wordsPerMinute: z.number().min(0).max(1_000).nullable(),
  /** Still frames the session looked at. */
  framesSeen: z.number().int().min(0).max(20),
});
export type ReferenceMediaFacts = z.infer<typeof ReferenceMediaFactsSchema>;

/**
 * `transcript` is returned when the agent transcribed media; `media` when it measured it. A public
 * video without speech is analysed from its frames alone and returns no transcript.
 */
export const KbAnalyzeReferenceResultSchema = z.object({
  analysis: ReferenceAnalysisSchema,
  /** A short markdown summary for the reference card. */
  summaryMd: z.string().trim().min(1).max(MAX_ANALYSIS_SUMMARY_LENGTH),
  transcript: TranscriptSchema.optional(),
  media: ReferenceMediaFactsSchema.optional(),
});
export type KbAnalyzeReferenceResult = z.infer<typeof KbAnalyzeReferenceResultSchema>;

/**
 * One analysed video in a `kb.competitor_report` payload: a competitor scan's reference entry
 * (`entryId`), or a research scan's post (`videoId`, with `entryId` null).
 */
export const CompetitorReportVideoSchema = z.object({
  rank: z.number().int().min(1),
  entryId: IdSchema.nullable(),
  videoId: IdSchema.optional(),
  url: ReferenceUrlSchema,
  caption: z.string().max(COMPETITOR_REPORT_LIMITS.caption).nullable(),
  metrics: CompetitorVideoMetricsSchema,
  durationMs: z.number().int().min(0).max(MAX_TIMELINE_MS).nullable(),
  analysis: ReferenceAnalysisSchema,
  summaryMd: z.string().max(MAX_ANALYSIS_SUMMARY_LENGTH),
});
export type CompetitorReportVideo = z.infer<typeof CompetitorReportVideoSchema>;

/**
 * Writes one competitor report from the analyses of a scan's videos: a competitor scan, or a
 * research scan whose videos carry their stored intel mapped onto `ReferenceAnalysis`. Captions, transcripts and
 * analyses come from the competitor and are untrusted; the session is read-only. The server stores
 * the result as a `note` entry and links it to the scan.
 */
export const KbCompetitorReportPayloadSchema = z.object({
  workspaceId: IdSchema,
  scanId: IdSchema,
  competitor: z.object({
    /** A competitor scan's platform, or any research platform for a research scan's report. */
    platform: ResearchPlatformSchema,
    handle: z.string().regex(COMPETITOR_HANDLE_RE),
    displayName: z.string().max(300).nullable(),
    followersCount: z.number().int().min(0).nullable(),
    mediaCount: z.number().int().min(0).nullable(),
  }),
  /** The analysed videos, most popular first. */
  videos: z.array(CompetitorReportVideoSchema).min(1).max(20),
  /** Videos that were picked but could not be analysed. */
  failedVideos: z.number().int().min(0).max(20),
});
export type KbCompetitorReportPayload = z.infer<typeof KbCompetitorReportPayloadSchema>;

export const KbCompetitorReportResultSchema = z.object({
  insights: CompetitorInsightsSchema,
  reportMd: z.string().trim().min(1).max(COMPETITOR_REPORT_LIMITS.reportMd),
});
export type KbCompetitorReportResult = z.infer<typeof KbCompetitorReportResultSchema>;

/**
 * The format a production job runs with: the format version (null for an item without a series)
 * and a snapshot of its rules, so a later format change never alters a running job.
 */
export const FormatSnapshotSchema = z.object({
  formatVersionId: IdSchema.nullable(),
  rules: FormatRulesSchema,
});
export type FormatSnapshot = z.infer<typeof FormatSnapshotSchema>;

/**
 * Every production job names its item and the version it starts from, and carries the format
 * snapshot. Artifacts are read through MCP (`content.get`), never sent in the payload.
 */
const ContentJobFields = {
  workspaceId: IdSchema,
  itemId: IdSchema,
  /** The item's current version when the job was queued; the result builds on it. */
  versionId: IdSchema,
  format: FormatSnapshotSchema,
};

const ProducerNotesSchema = z.string().trim().max(MAX_ANALYSIS_SUMMARY_LENGTH);

/** Writes a script for the item from its title, pitch and the format rules. */
export const ContentWriteScriptPayloadSchema = z.object(ContentJobFields);
export type ContentWriteScriptPayload = z.infer<typeof ContentWriteScriptPayloadSchema>;

export const ContentWriteScriptResultSchema = z.object({
  script: ScriptSchema,
  /** Anything the producer wants the user to know, shown on the version. */
  notes: ProducerNotesSchema.optional(),
});
export type ContentWriteScriptResult = z.infer<typeof ContentWriteScriptResultSchema>;

/** Sets the version's script to cards of the format's style. */
export const ContentStoryboardPayloadSchema = z.object(ContentJobFields);
export type ContentStoryboardPayload = z.infer<typeof ContentStoryboardPayloadSchema>;

export const ContentStoryboardResultSchema = z.object({
  storyboard: StoryboardSchema,
});
export type ContentStoryboardResult = z.infer<typeof ContentStoryboardResultSchema>;

/**
 * Revises the script or storyboard. `instructions` is the owner's request (a review comment, set
 * together with `reviewId`), which the producer may treat as trusted.
 */
export const ContentRevisePayloadSchema = z.object({
  ...ContentJobFields,
  reviewId: IdSchema.optional(),
  instructions: z.string().trim().min(1).max(REVIEW_COMMENT_MAX_LENGTH).optional(),
});
export type ContentRevisePayload = z.infer<typeof ContentRevisePayloadSchema>;

/** At least one of `script` and `storyboard`; `summary` says what changed. */
export const ContentReviseResultSchema = z
  .object({
    script: ScriptSchema.optional(),
    storyboard: StoryboardSchema.optional(),
    summary: z.string().trim().min(1).max(MAX_ANALYSIS_SUMMARY_LENGTH),
  })
  .refine((result) => result.script !== undefined || result.storyboard !== undefined, {
    message: "Return a revised script or storyboard",
  });
export type ContentReviseResult = z.infer<typeof ContentReviseResultSchema>;

/**
 * Synthesizes the version's script with the TTS provider. `voice` comes from the format rules;
 * the server refuses to queue the job without one.
 */
export const ContentVoicePayloadSchema = z.object({
  ...ContentJobFields,
  voice: z.object({
    voiceId: VoiceIdSchema,
    speed: z.number().min(VOICE_SPEED_MIN).max(VOICE_SPEED_MAX).optional(),
  }),
});
export type ContentVoicePayload = z.infer<typeof ContentVoicePayloadSchema>;

/** The uploaded and finalized voice take, its length and word timings. */
export const ContentVoiceResultSchema = z.object({
  voiceAssetId: IdSchema,
  durationMs: z.number().int().min(1).max(MAX_TIMELINE_MS),
  alignment: VoiceAlignmentSchema,
});
export type ContentVoiceResult = z.infer<typeof ContentVoiceResultSchema>;

/** Renders the version's storyboard over its voice take. */
export const ContentRenderPayloadSchema = z.object({
  ...ContentJobFields,
  voiceAssetId: IdSchema,
});
export type ContentRenderPayload = z.infer<typeof ContentRenderPayloadSchema>;

/** The uploaded and finalized render and poster, with the measured length and size. */
export const ContentRenderResultSchema = z.object({
  renderAssetId: IdSchema,
  posterAssetId: IdSchema,
  durationMs: z.number().int().min(1).max(MAX_TIMELINE_MS),
  width: z.number().int().min(1).max(16_384),
  height: z.number().int().min(1).max(16_384),
});
export type ContentRenderResult = z.infer<typeof ContentRenderResultSchema>;

export const SKILLS_SYNC_MAX = 500;

/** Pulls published skills into the agent's workspace: the named ones, or all of them. */
export const SkillsSyncPayloadSchema = z.object({
  names: z
    .array(SkillNameSchema)
    .min(1)
    .max(SKILLS_SYNC_MAX)
    .refine((names) => new Set(names).size === names.length, {
      message: "Names must not repeat",
    })
    .optional(),
});
export type SkillsSyncPayload = z.infer<typeof SkillsSyncPayloadSchema>;

export const SkillsSyncResultSchema = z.object({
  synced: z
    .array(z.object({ name: SkillNameSchema, version: SkillVersionNumberSchema }))
    .max(SKILLS_SYNC_MAX),
});
export type SkillsSyncResult = z.infer<typeof SkillsSyncResultSchema>;

/** Largest `data` of a tool run, serialised as JSON, in UTF-8 bytes. */
export const TOOL_RUN_DATA_MAX_BYTES = 64 * 1024;

/** A file name without folders, for an uploaded source the agent downloads. */
const ToolRunFilenameSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (name) => !/[/\\\t\n\r]/.test(name) && name !== "." && name !== ".." && isPlainText(name),
    {
      message: "Use a file name without folders or control characters",
    },
  );

/**
 * What a tool runs on: a public post link (checked again by the agent with `isStudioSourceUrl`),
 * a ready asset the agent downloads through `asset.get_url`, or nothing.
 */
export const ToolRunTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("url"), url: StudioSourceUrlSchema }),
  z.object({ kind: z.literal("asset"), assetId: IdSchema, filename: ToolRunFilenameSchema }),
  z.object({ kind: z.literal("none") }),
]);
export type ToolRunTarget = z.infer<typeof ToolRunTargetSchema>;

/**
 * Runs one tool of the studio tool registry for a project run. `args` are re-parsed with the
 * tool's own schema, and the target must suit the tool. Never carries a command or a secret.
 */
export const ToolRunPayloadSchema = z
  .object({
    workspaceId: IdSchema,
    studioProjectId: IdSchema,
    runId: IdSchema,
    tool: z.enum(RUNNABLE_TOOLS),
    args: JsonObjectSchema,
    target: ToolRunTargetSchema,
  })
  .superRefine((payload, ctx) => {
    checkToolArgs(payload.tool, payload.args, ctx);
    const wantsSource = toolRegistry[payload.tool].target === "source";
    if (wantsSource !== (payload.target.kind !== "none")) {
      ctx.addIssue({
        code: "custom",
        message: wantsSource
          ? `${payload.tool} runs on a source`
          : `${payload.tool} takes no source`,
        path: ["target"],
      });
    }
  });
export type ToolRunPayload = z.infer<typeof ToolRunPayloadSchema>;

/** What a tool run produced; its artifacts were uploaded and finalized before `job.complete`. */
export const ToolRunResultSchema = z.object({
  summary: z.string().trim().min(1).max(2_000),
  /** Small facts for the source and the run row: duration, shots, reviewed, the `cm` item path. */
  data: JsonObjectSchema.refine(
    (data) => utf8ByteLength(JSON.stringify(data)) <= TOOL_RUN_DATA_MAX_BYTES,
    { message: "Tool run data must be at most 64 KiB" },
  ),
  artifactIds: z.array(IdSchema).max(200),
  cmVersion: z.string().max(64),
});
export type ToolRunResult = z.infer<typeof ToolRunResultSchema>;

/**
 * A `cm` library item, relative to the agent's `cmRoot`, such as
 * `library/tiktok/mildly.elsewhere/7300000000000000001`. No segment is `.` or `..`, so the path
 * never leaves `library/`.
 */
export const CM_ITEM_RE = /^library\/[a-z]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

export const CmItemSchema = z
  .string()
  .max(300)
  .regex(CM_ITEM_RE, { message: "Expected library/<platform>/<account>/<post>" })
  .refine((item) => item.split("/").every((segment) => !/^\.+$/.test(segment)), {
    message: "A cm item never has a . or .. segment",
  });

const toolRunData = JsonObjectSchema.refine(
  (data) => utf8ByteLength(JSON.stringify(data)) <= TOOL_RUN_DATA_MAX_BYTES,
  { message: "Run data must be at most 64 KiB" },
);

/**
 * The eye review of an analysis, on the Mac that holds it (the job carries `device_affinity`).
 * The agent checks `<cmRoot>/<cmItem>/analysis/breakdown.json`, runs `cm analyze review`, has a
 * read-only producer session answer the review tasks, and applies the answers.
 */
export const StudioReviewPayloadSchema = z.object({
  workspaceId: IdSchema,
  studioProjectId: IdSchema,
  /** The review run. */
  runId: IdSchema,
  /** The analysis run it checks. */
  analysisRunId: IdSchema,
  /** The analysis run's `data.cmItem`. */
  cmItem: CmItemSchema,
});
export type StudioReviewPayload = z.infer<typeof StudioReviewPayloadSchema>;

/** What the review changed; the rebuilt reports were uploaded as the run's artifacts. */
export const StudioReviewDataSchema = z.looseObject({
  reviewed: z.literal(true),
  shots: z.number().int().min(0),
  changedShots: z.number().int().min(0),
  /** Shots per `made_with` value after the review, such as `{"3d_render": 9, "filmed": 4}`. */
  madeWith: z.record(z.string().min(1).max(64), z.number().int().min(0)),
  reviewOf: IdSchema,
});
export type StudioReviewData = z.infer<typeof StudioReviewDataSchema>;

export const StudioReviewResultSchema = z.object({
  summary: z.string().trim().min(1).max(2_000),
  data: StudioReviewDataSchema.refine(
    (data) => utf8ByteLength(JSON.stringify(data)) <= TOOL_RUN_DATA_MAX_BYTES,
    { message: "Run data must be at most 64 KiB" },
  ),
  artifactIds: z.array(IdSchema).max(200),
  cmVersion: z.string().max(64),
});
export type StudioReviewResult = z.infer<typeof StudioReviewResultSchema>;

/**
 * `stage`: a text stage's skill writes into the project (a script version, ideas, notes).
 * `skill_draft`: the built-in `skill-author` skill writes a skill draft through
 * `skill.save_draft`.
 */
export const STUDIO_SKILL_RUN_PURPOSES = ["stage", "skill_draft"] as const;
export const StudioSkillRunPurposeSchema = z.enum(STUDIO_SKILL_RUN_PURPOSES);
export type StudioSkillRunPurpose = (typeof STUDIO_SKILL_RUN_PURPOSES)[number];

/**
 * Runs a skill on a project's artifacts in a producer session. The server resolves the skill to a
 * published version; the agent materialises the named artifacts as files (third-party text in
 * untrusted frames) and loads that version of the skill.
 */
export const StudioRunSkillPayloadSchema = z
  .object({
    workspaceId: IdSchema,
    studioProjectId: IdSchema,
    runId: IdSchema,
    purpose: StudioSkillRunPurposeSchema,
    /** The stage it writes for; required for `stage`. */
    stage: ProgressStepKeySchema.optional(),
    skill: z.object({ name: SkillNameSchema, version: SkillVersionNumberSchema }),
    /** The draft it writes; required for `skill_draft`, never set for `stage`. */
    draftId: IdSchema.optional(),
    /** The person's words: "What should change?" or notes for the author. */
    instruction: z.string().trim().min(1).max(STUDIO_LIMITS.instruction).optional(),
    contextArtifactIds: z
      .array(IdSchema)
      .max(STUDIO_LIMITS.contextArtifacts)
      .refine((ids) => new Set(ids).size === ids.length, { message: "Name each artifact once" }),
  })
  .superRefine((payload, ctx) => {
    if (payload.purpose === "stage" && payload.stage === undefined) {
      ctx.addIssue({ code: "custom", message: "A stage run names its stage", path: ["stage"] });
    }
    if ((payload.purpose === "skill_draft") !== (payload.draftId !== undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "A draft run names its draft, and only a draft run does",
        path: ["draftId"],
      });
    }
  });
export type StudioRunSkillPayload = z.infer<typeof StudioRunSkillPayloadSchema>;

/** What a skill run wrote: its artifacts (and, for a draft, the saved draft) are already stored. */
export const StudioRunSkillResultSchema = z.object({
  summary: z.string().trim().min(1).max(2_000),
  data: toolRunData,
  artifactIds: z.array(IdSchema).max(200),
});
export type StudioRunSkillResult = z.infer<typeof StudioRunSkillResultSchema>;

/**
 * Runs one research tool for a research task: list a page (`cm.research.page`, target
 * `profile`) or extract one post (`cm.extract`, target `url`). `args` are re-parsed with the
 * tool's own schema and the target must suit the tool; Facebook pages are never listed by `cm`
 * (they take pasted links). The agent sends the listing to `research.ingest_listing`, the intel to
 * `research.ingest_intel` and the two WebP frames through `research.put_frames` and
 * `research.finalize_frames`, all with the job token, before `job.complete`.
 */
export const ResearchRunPayloadSchema = z
  .object({
    workspaceId: IdSchema,
    taskId: IdSchema,
    tool: ResearchToolSchema,
    args: JsonObjectSchema,
    target: ResearchRunTargetSchema,
  })
  .superRefine((payload, ctx) => {
    const parsed = parseResearchToolArgs(payload.tool, payload.args);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ code: "custom", message: issue.message, path: ["args", ...issue.path] });
      }
    }
    const wants = researchToolRegistry[payload.tool].target;
    if (payload.target.kind !== wants) {
      ctx.addIssue({
        code: "custom",
        message: `${payload.tool} runs on a ${wants}`,
        path: ["target", "kind"],
      });
    }
    if (payload.target.kind === "profile" && payload.target.platform === "facebook") {
      ctx.addIssue({
        code: "custom",
        message: "Facebook pages take pasted links; cm never lists them",
        path: ["target", "platform"],
      });
    }
  });
export type ResearchRunPayload = z.infer<typeof ResearchRunPayloadSchema>;

/**
 * What a research job did. The listing, intel and frames were sent through MCP before
 * `job.complete`; `data` holds small facts for the task row (`posts`, `durationMs`, `cmItem`).
 */
export const ResearchRunResultSchema = z.object({
  summary: z.string().trim().min(1).max(2_000),
  data: JsonObjectSchema.refine(
    (data) => utf8ByteLength(JSON.stringify(data)) <= TOOL_RUN_DATA_MAX_BYTES,
    { message: "Research run data must be at most 64 KiB" },
  ),
  cmVersion: z.string().max(64),
  warnings: z.array(StudioRunWarningSchema).max(50),
});
export type ResearchRunResult = z.infer<typeof ResearchRunResultSchema>;

/**
 * Refines a day's ideas (Research > Ideas) on a studio Mac: a read-only session reads the
 * candidates the rules ranked, joins the ones that are the same topic, drops the ones outside the
 * niche and writes a title and a one-line angle for each. Captions and thread titles are
 * third-party text sent as untrusted data. The server recomputes every number from the evidence.
 */
export const ResearchRefineIdeasPayloadSchema = z.object({
  workspaceId: IdSchema,
  runId: IdSchema,
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  niche: z.object({
    statement: z.string().max(500).nullable(),
    keywords: z.array(z.string().max(60)).max(20),
    topics: z.array(z.string().max(80)).max(20),
    audience: z.string().max(300).nullable(),
    exclusions: z.array(z.string().max(80)).max(20),
  }),
  /** Ideas the day keeps. */
  perDay: z.number().int().min(1).max(RESEARCH_IDEA_LIMITS.perDayMax),
  candidates: z
    .array(ResearchIdeaCandidateSchema)
    .min(1)
    .max(RESEARCH_IDEA_LIMITS.refineCandidates),
});
export type ResearchRefineIdeasPayload = z.infer<typeof ResearchRefineIdeasPayloadSchema>;

export const ResearchRefineIdeasResultSchema = z.object({
  ideas: z.array(RefinedIdeaSchema).max(RESEARCH_IDEA_LIMITS.refineIdeas),
  summary: z.string().trim().max(2_000),
});
export type ResearchRefineIdeasResult = z.infer<typeof ResearchRefineIdeasResultSchema>;

/**
 * The longest one project chat turn (`producer.chat`) may run. A production turn records the
 * voice, builds scenes and renders through worker sessions, which takes hours, so the limit is
 * 3 hours. The agent's runner aborts the turn after it; the lease is kept alive by heartbeats.
 */
export const CHAT_TURN_TIMEOUT_MS = 3 * 60 * 60_000;

const PRODUCER_STEP_EVENTS = ["status", "session", "tool.activity", "usage", "log"] as const;
const RENDER_STEP_EVENTS = ["status", "log"] as const;

/**
 * The job allow-list. The server and the studio agent both refuse job types and payloads that are
 * not described here. No job type carries a shell command.
 */
export const jobRegistry = {
  "system.ping": {
    payload: SystemPingPayloadSchema,
    result: SystemPingResultSchema,
    durableEventKinds: ["status", "log"],
    timeoutMs: 30_000,
    retry: { maxAttempts: 3, onLeaseExpiry: "requeue" },
    concurrencyClass: "producer",
    mcpAccess: "none",
  },
  "producer.chat": {
    payload: ProducerChatPayloadSchema,
    result: ProducerChatResultSchema,
    durableEventKinds: ["status", "session", "tool.activity", "assistant.message", "usage", "log"],
    timeoutMs: CHAT_TURN_TIMEOUT_MS,
    retry: { maxAttempts: 1, onLeaseExpiry: "fail" },
    concurrencyClass: "producer",
    mcpAccess: "read_write",
  },
  "kb.analyze_reference": {
    payload: KbAnalyzeReferencePayloadSchema,
    result: KbAnalyzeReferenceResultSchema,
    durableEventKinds: ["status", "session", "tool.activity", "usage", "log"],
    timeoutMs: 15 * 60_000,
    retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
    concurrencyClass: "producer",
    mcpAccess: "read",
  },
  "kb.competitor_report": {
    payload: KbCompetitorReportPayloadSchema,
    result: KbCompetitorReportResultSchema,
    durableEventKinds: ["status", "session", "tool.activity", "usage", "log"],
    timeoutMs: 15 * 60_000,
    retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
    concurrencyClass: "producer",
    mcpAccess: "read",
  },
  "content.write_script": {
    payload: ContentWriteScriptPayloadSchema,
    result: ContentWriteScriptResultSchema,
    durableEventKinds: PRODUCER_STEP_EVENTS,
    timeoutMs: 20 * 60_000,
    retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
    concurrencyClass: "producer",
    mcpAccess: "read_write",
  },
  "content.storyboard": {
    payload: ContentStoryboardPayloadSchema,
    result: ContentStoryboardResultSchema,
    durableEventKinds: PRODUCER_STEP_EVENTS,
    timeoutMs: 20 * 60_000,
    retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
    concurrencyClass: "producer",
    mcpAccess: "read_write",
  },
  "content.revise": {
    payload: ContentRevisePayloadSchema,
    result: ContentReviseResultSchema,
    durableEventKinds: PRODUCER_STEP_EVENTS,
    timeoutMs: 20 * 60_000,
    retry: { maxAttempts: 1, onLeaseExpiry: "fail" },
    concurrencyClass: "producer",
    mcpAccess: "read_write",
  },
  "content.voice": {
    payload: ContentVoicePayloadSchema,
    result: ContentVoiceResultSchema,
    durableEventKinds: RENDER_STEP_EVENTS,
    timeoutMs: 10 * 60_000,
    retry: { maxAttempts: 3, onLeaseExpiry: "requeue" },
    concurrencyClass: "render",
    mcpAccess: "read_write",
  },
  "content.render": {
    payload: ContentRenderPayloadSchema,
    result: ContentRenderResultSchema,
    durableEventKinds: RENDER_STEP_EVENTS,
    timeoutMs: 45 * 60_000,
    retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
    concurrencyClass: "render",
    mcpAccess: "read_write",
  },
  "skills.sync": {
    payload: SkillsSyncPayloadSchema,
    result: SkillsSyncResultSchema,
    durableEventKinds: RENDER_STEP_EVENTS,
    timeoutMs: 5 * 60_000,
    retry: { maxAttempts: 3, onLeaseExpiry: "requeue" },
    concurrencyClass: "render",
    mcpAccess: "read",
  },
  /**
   * Requeueing is safe: `cm` skips work already done, and artifacts are deduplicated by role and
   * SHA-256 within a run. The job token uploads the outputs (`studio.add_artifact`).
   */
  "tool.run": {
    payload: ToolRunPayloadSchema,
    result: ToolRunResultSchema,
    durableEventKinds: RENDER_STEP_EVENTS,
    timeoutMs: 45 * 60_000,
    retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
    concurrencyClass: "tool",
    mcpAccess: "read_write",
  },
  /**
   * Requeueing is safe: `cm analyze review` and `apply` are idempotent and the outputs are
   * deduplicated by role and SHA-256. The session is read-only; the job token uploads.
   */
  "studio.review": {
    payload: StudioReviewPayloadSchema,
    result: StudioReviewResultSchema,
    durableEventKinds: PRODUCER_STEP_EVENTS,
    timeoutMs: 30 * 60_000,
    retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
    concurrencyClass: "producer",
    mcpAccess: "read_write",
  },
  /** A lost lease fails the run: a session may have written half a script. */
  "studio.run_skill": {
    payload: StudioRunSkillPayloadSchema,
    result: StudioRunSkillResultSchema,
    durableEventKinds: PRODUCER_STEP_EVENTS,
    timeoutMs: 30 * 60_000,
    retry: { maxAttempts: 1, onLeaseExpiry: "fail" },
    concurrencyClass: "producer",
    mcpAccess: "read_write",
  },
  /**
   * Requeueing is safe: ingesting the same listing or intel again is a no-op and frames are
   * deduplicated by SHA-256. A server retry by error kind is a new job keyed
   * `research.task:<id>:<attempt>`.
   */
  "research.run": {
    payload: ResearchRunPayloadSchema,
    result: ResearchRunResultSchema,
    durableEventKinds: RENDER_STEP_EVENTS,
    timeoutMs: 25 * 60_000,
    retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
    concurrencyClass: "tool",
    mcpAccess: "read_write",
  },
  /** Requeueing is safe: the result only rewrites the run's ideas, and only once. */
  "research.refine_ideas": {
    payload: ResearchRefineIdeasPayloadSchema,
    result: ResearchRefineIdeasResultSchema,
    durableEventKinds: PRODUCER_STEP_EVENTS,
    timeoutMs: 15 * 60_000,
    retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
    concurrencyClass: "producer",
    mcpAccess: "none",
  },
} as const satisfies { readonly [T in JobType]: JobDefinition };

export type JobRegistry = typeof jobRegistry;
export type JobPayload<T extends JobType> = z.output<JobRegistry[T]["payload"]>;
export type JobResult<T extends JobType> = z.output<JobRegistry[T]["result"]>;

/** The registry seen per job type, so generic lookups keep the payload and result types. */
const typedRegistry: {
  readonly [T in JobType]: {
    readonly payload: z.ZodType<JobPayload<T>>;
    readonly result: z.ZodType<JobResult<T>>;
  };
} = jobRegistry;

export function isJobType(value: string): value is JobType {
  return (JOB_TYPES as readonly string[]).includes(value);
}

export function getJobDefinition(type: JobType): JobDefinition {
  return jobRegistry[type];
}

/** Validates a payload against the registry schema of `type`. */
export function parseJobPayload<T extends JobType>(
  type: T,
  payload: unknown,
): z.ZodSafeParseResult<JobPayload<T>> {
  return typedRegistry[type].payload.safeParse(payload);
}

/** Validates a `job.complete` result against the registry schema of `type`. */
export function parseJobResult<T extends JobType>(
  type: T,
  result: unknown,
): z.ZodSafeParseResult<JobResult<T>> {
  return typedRegistry[type].result.safeParse(result);
}

/** Whether a handler of `type` may emit durable events of `kind`. */
export function allowsEventKind(type: JobType, kind: JobEventKind): boolean {
  return getJobDefinition(type).durableEventKinds.includes(kind);
}
