import type {
  Asset,
  Channel,
  ContentItem,
  ContentVersion,
  ContentVersionSummary,
  DevicesCapacity,
  JobSummary,
  KbEntry,
  Message,
  PublishAttempt,
  ReferenceAnalysis,
  Review,
  ScheduledPost,
  ScheduledTask,
  Script,
  SkillDraft,
  SkillVersionSummary,
  Storyboard,
  StudioArtifact,
  StudioProject,
  StudioRun,
  StudioStageReview,
  VoiceAlignment,
  Workspace,
} from "../src";
import { emptyStudioPipeline, studioPipelineStage } from "../src";

export const ids = {
  user: "4f6d1c2a-8b3e-4a5f-9c7d-1e2f3a4b5c6d",
  workspace: "0b1c2d3e-4f50-4612-8a7b-9c0d1e2f3a4b",
  conversation: "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d",
  message: "9d8c7b6a-5f4e-4d3c-9b2a-1f0e9d8c7b6a",
  job: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  device: "6c5b4a39-2817-4f06-a5e4-d3c2b1a09f8e",
  entry: "3e2d1c0b-9a8f-4e7d-8c6b-5a4f3e2d1c0b",
  item: "8b7a6f5e-4d3c-4b2a-9f1e-0d9c8b7a6f5e",
  version: "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f",
  voice: "7f6e5d4c-3b2a-4190-8f7e-6d5c4b3a2190",
  render: "4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d",
  poster: "9e8d7c6b-5a49-4382-a716-05f4e3d2c1b0",
  review: "6d7e8f90-1a2b-4c3d-8e4f-5a6b7c8d9e0f",
  series: "0f1e2d3c-4b5a-4697-8877-665544332211",
  format: "5e4d3c2b-1a09-4f8e-9d7c-6b5a49382716",
  formatVersion: "3b4c5d6e-7f80-4192-a3b4-c5d6e7f80912",
  skill: "1f2e3d4c-5b6a-4798-8a9b-0c1d2e3f4a5b",
  asset: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
  channel: "c0d1e2f3-a4b5-4c6d-8e7f-a0b1c2d3e4f5",
  channel2: "d1e2f3a4-b5c6-4d7e-9f80-b1c2d3e4f5a6",
  post: "e2f3a4b5-c6d7-4e8f-a091-c2d3e4f5a6b7",
  task: "f3a4b5c6-d7e8-4f90-81a2-d3e4f5a6b7c8",
  attempt: "a4b5c6d7-e8f9-4a01-92b3-e4f5a6b7c8d9",
  studioProject: "b5c6d7e8-f9a0-4b12-83c4-f5a6b7c8d9e0",
  studioSource: "c6d7e8f9-a0b1-4c23-94d5-a6b7c8d9e0f1",
  studioRun: "d7e8f9a0-b1c2-4d34-a5e6-b7c8d9e0f1a2",
  studioArtifact: "e8f9a0b1-c2d3-4e45-b6f7-c8d9e0f1a2b3",
  skillDraft: "f9a0b1c2-d3e4-4f56-87a8-d9e0f1a2b3c4",
} as const;

export const at = "2026-10-12T09:30:00.000Z";

export const workspace: Workspace = {
  id: ids.workspace,
  slug: "rust-in-60-seconds",
  name: "Rust in 60 seconds",
  description: null,
  status: "active",
  color: "thread",
  iconUrl: null,
  timeZone: "UTC",
  createdAt: at,
  updatedAt: at,
  archivedAt: null,
};

export const message: Message = {
  id: ids.message,
  conversationId: ids.conversation,
  role: "user",
  authorUserId: ids.user,
  jobId: null,
  clientMessageId: "7e6d5c4b-3a29-4180-9f7e-6d5c4b3a2918",
  content: { text: "Draft three hooks about ownership." },
  createdAt: at,
};

export const job: JobSummary = {
  id: ids.job,
  type: "producer.chat",
  status: "queued",
  workspaceId: ids.workspace,
  conversationId: ids.conversation,
  claimedByDevice: null,
  attempt: 0,
  maxAttempts: 1,
  error: null,
  createdAt: at,
  dispatchedAt: null,
  startedAt: null,
  finishedAt: null,
  cancelRequestedAt: null,
};

export const kbEntry: KbEntry = {
  id: ids.entry,
  workspaceId: ids.workspace,
  kind: "decision",
  title: "Open every video with the result",
  bodyMd: "Viewers decide in the first second.",
  tags: ["hooks", "format"],
  data: { decision: "Show the finished result first", status: "active" },
  sourceUrl: null,
  conversationId: ids.conversation,
  createdVia: "ui",
  createdBy: ids.user,
  createdAt: at,
  updatedAt: at,
};

export const analysis: ReferenceAnalysis = {
  hook: { text: "This one line saves you an hour", type: "bold-claim", timeToHookMs: 800 },
  structure: [
    { label: "Hook", startMs: 0, endMs: 2_000, summary: "States the payoff up front." },
    { label: "Demo", startMs: 2_000, endMs: 24_000, summary: "Shows the command running." },
  ],
  pacing: { wordsPerMinute: 190, cutsPerMinute: 24, notes: "A cut on every sentence." },
  retention: [{ technique: "Open loop", evidence: "Promises a second trick at the end." }],
  visualStyle: "Terminal close-ups with bold captions.",
  cta: "Follow for part two.",
  takeaways: ["Show the result in the first second."],
  applicability: "Fits the Rust series: lead with the compiler output.",
};

export const script: Script = {
  title: "Borrowing in one minute",
  hook: "Rust will not let you hold two pens at once.",
  segments: [
    { id: "s1", text: "Rust will not let you hold two pens at once." },
    {
      id: "s2",
      text: "One mutable borrow, or many shared ones.",
      onScreenText: "&mut or &, never both",
    },
    { id: "s3", text: "Follow for part two." },
  ],
  cta: "Follow for part two.",
  caption: "The borrow checker in one rule.",
  hashtags: ["rustlang", "programming"],
  estimatedDurationMs: 32_000,
};

export const storyboard: Storyboard = {
  styleId: "vox-explainer",
  fps: 30,
  aspect: "9:16",
  frames: [
    {
      id: "f1",
      segmentId: "s1",
      startMs: 0,
      endMs: 6_000,
      cardId: "vox-explainer.t1.section.circle",
      slots: { kicker: "Rust", headline: "Two pens, one hand" },
    },
    {
      id: "f2",
      segmentId: "s2",
      startMs: 6_000,
      endMs: 14_000,
      cardId: "vox-explainer.t1.section.markerbox",
      slots: { line1: "&mut", line2: "or", line3: "&" },
      notes: "Hold on the rule.",
    },
  ],
};

export const alignment: VoiceAlignment = {
  words: [
    { text: "Rust", startMs: 0, endMs: 320 },
    { text: "will", startMs: 320, endMs: 480 },
    { text: "not", startMs: 480, endMs: 700 },
  ],
};

export const contentItem: ContentItem = {
  id: ids.item,
  workspaceId: ids.workspace,
  seriesId: ids.series,
  title: "Borrowing in one minute",
  pitch: "The borrow checker as one rule.",
  topic: null,
  state: "review",
  currentVersionId: ids.version,
  versionNo: 4,
  format: "reel",
  durationMs: 41_000,
  posterAssetId: ids.poster,
  preview: { assetId: ids.poster, type: "image" },
  targetAt: at,
  autopilotTarget: null,
  lastError: null,
  createdVia: "ui",
  createdBy: ids.user,
  createdAt: at,
  updatedAt: at,
  archivedAt: null,
};

export const versionSummary: ContentVersionSummary = {
  id: ids.version,
  itemId: ids.item,
  versionNo: 4,
  stage: "review",
  parentVersionId: null,
  formatVersionId: ids.formatVersion,
  hasScript: true,
  hasStoryboard: true,
  format: "reel",
  media: [],
  voiceAssetId: ids.voice,
  renderAssetId: ids.render,
  posterAssetId: ids.poster,
  notes: null,
  createdVia: "job",
  createdByUser: null,
  jobId: ids.job,
  createdAt: at,
};

export const version: ContentVersion = {
  ...versionSummary,
  script,
  storyboard,
  caption: null,
};

export const asset: Asset = {
  id: ids.render,
  workspaceId: ids.workspace,
  itemId: ids.item,
  kind: "render",
  status: "ready",
  filename: "final.mp4",
  mime: "video/mp4",
  bytes: 12_345_678,
  sha256: "a".repeat(64),
  width: 1080,
  height: 1920,
  durationMs: 41_000,
  probe: { durationMs: 41_000, width: 1080, height: 1920, fps: 30, videoCodec: "h264" },
  createdAt: at,
  finalizedAt: at,
};

export const review: Review = {
  id: ids.review,
  itemId: ids.item,
  versionId: ids.version,
  decision: "request_changes",
  comment: "Open on the error message instead.",
  enqueueRevision: true,
  userId: ids.user,
  actorKind: "user",
  createdAt: at,
};

export const skillVersion: SkillVersionSummary = {
  skillId: ids.skill,
  name: "scriptwriting",
  kind: "skill",
  version: 3,
  checksum: "b".repeat(64),
  changelog: "Tighter hooks.",
  fileCount: 2,
  bytes: 4_096,
  publishedByUser: ids.user,
  publishedAt: at,
};

export const channel: Channel = {
  id: ids.channel,
  workspaceId: ids.workspace,
  platform: "instagram",
  displayName: "Rust in 60 seconds",
  externalId: "17841400000000001",
  username: "rustin60",
  parentChannelId: ids.channel2,
  status: "active",
  dryRun: true,
  requiresApproval: false,
  connected: true,
  scopes: ["instagram_basic", "instagram_content_publish"],
  tokenExpiresAt: "2026-12-11T09:30:00.000Z",
  liveBlocker: "publishing_dry_run",
  createdAt: at,
  updatedAt: at,
  disabledAt: null,
};

export const post: ScheduledPost = {
  id: ids.post,
  workspaceId: ids.workspace,
  itemId: ids.item,
  versionId: ids.version,
  channelId: ids.channel,
  seriesId: ids.series,
  platform: "instagram",
  scheduledAt: "2026-10-14T13:00:00.000Z",
  status: "queued",
  dryRun: true,
  publishMode: "auto",
  externalId: null,
  permalink: null,
  attempts: 0,
  lastError: null,
  publishedAt: null,
  options: {},
  publishAs: null,
  item: {
    title: "Borrowing in one minute",
    state: "scheduled",
    format: "reel",
    posterAssetId: ids.poster,
    preview: { assetId: ids.poster, type: "image" },
  },
  createdAt: at,
  updatedAt: at,
};

export const publishAttempt: PublishAttempt = {
  id: ids.attempt,
  postId: ids.post,
  attempt: 1,
  adapter: "instagram",
  dryRun: true,
  request: {
    method: "POST",
    path: "/17841400000000001/media",
    body: { media_type: "REELS", caption: "The borrow checker in one rule." },
  },
  response: null,
  error: null,
  startedAt: at,
  finishedAt: at,
};

export const deadTask: ScheduledTask = {
  id: ids.task,
  kind: "post.publish",
  status: "dead",
  runAt: at,
  payload: { postId: ids.post },
  attempts: 5,
  maxAttempts: 5,
  dedupeKey: `publish:${ids.post}`,
  lastError: { code: "transient", message: "The platform timed out.", at },
  lockedUntil: null,
  createdAt: at,
  finishedAt: at,
};

/** A fresh value per run, so the suite holds no credential-like literals. */
export const fakeSecret = (label: string): string => `${label}-${crypto.randomUUID()}`;

export const studioRun: StudioRun = {
  id: ids.studioRun,
  studioProjectId: ids.studioProject,
  workspaceId: ids.workspace,
  kind: "tool",
  sourceId: ids.studioSource,
  stage: "research",
  tool: "cm.analyze",
  toolLabel: "Analyse",
  args: {},
  executor: "agent",
  status: "running",
  progress: { phase: "breakdown", done: 5, total: 8, fraction: 0.62 },
  summary: null,
  data: {},
  error: null,
  jobId: ids.job,
  deviceId: ids.device,
  device: { id: ids.device, name: "Mac mini", online: true },
  skill: null,
  wait: null,
  attempt: 1,
  retryOf: null,
  parentRunId: null,
  warnings: [],
  requestedVia: "ui",
  requestedBy: { kind: "user", userId: ids.user, label: "Test User" },
  conversationId: null,
  artifactCount: 0,
  createdAt: at,
  startedAt: at,
  finishedAt: null,
};

const pipeline = emptyStudioPipeline();

export const studioProject: StudioProject = {
  id: ids.studioProject,
  workspaceId: ids.workspace,
  title: "How a hole becomes a tunnel",
  brief: "A Build Ladder reel on tunnel boring machines.",
  status: "active",
  pipeline,
  ...studioPipelineStage(pipeline),
  recipe: null,
  seriesId: null,
  itemIds: [],
  format: null,
  cover: null,
  localPath: null,
  conversationId: null,
  counts: { sources: 1, runs: 1, activeRuns: 1, artifacts: 0, notes: 0, openComments: 0 },
  activeRun: {
    id: studioRun.id,
    studioProjectId: studioRun.studioProjectId,
    sourceId: studioRun.sourceId,
    stage: studioRun.stage,
    tool: studioRun.tool,
    toolLabel: studioRun.toolLabel,
    executor: studioRun.executor,
    status: studioRun.status,
    progress: studioRun.progress,
    createdAt: studioRun.createdAt,
    startedAt: studioRun.startedAt,
    finishedAt: studioRun.finishedAt,
  },
  createdVia: "ui",
  createdBy: ids.user,
  createdAt: at,
  updatedAt: at,
  archivedAt: null,
};

export const studioArtifact: StudioArtifact = {
  id: ids.studioArtifact,
  studioProjectId: ids.studioProject,
  runId: ids.studioRun,
  sourceId: ids.studioSource,
  kind: "document",
  role: "analysis.workflow",
  title: "Remake workflow",
  hasText: true,
  textBytes: 1_024,
  asset: null,
  origin: "run",
  pinned: false,
  position: 0,
  createdBy: { kind: "system", userId: null, label: "Studio agent" },
  createdAt: at,
};

export const studioReview: StudioStageReview = {
  id: "f9a0b1c2-d3e4-4f56-87a8-d9e0f1a2b3c4",
  studioProjectId: ids.studioProject,
  stage: "script",
  round: 1,
  state: "requested",
  summary: "Script v3 and the storyboard. **Check the hook.**",
  artifactIds: [ids.studioArtifact],
  requestedBy: { kind: "agent", userId: ids.user, label: "Claude Code" },
  requestedAt: at,
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
};

export const skillDraft: SkillDraft = {
  id: ids.skillDraft,
  workspaceId: ids.workspace,
  studioProjectId: ids.studioProject,
  name: "rust-in-60-seconds-mildly-elsewhere-style",
  kind: "skill",
  files: [
    {
      path: "SKILL.md",
      content:
        "---\nname: rust-in-60-seconds-mildly-elsewhere-style\ndescription: A ladder.\n---\n",
    },
    {
      path: "skill.json",
      content: JSON.stringify({
        name: "rust-in-60-seconds-mildly-elsewhere-style",
        kind: "skill",
        description: "A ladder.",
      }),
    },
  ],
  status: "ready",
  basedOn: null,
  sourceArtifactIds: [ids.studioArtifact],
  runId: ids.studioRun,
  publishedSkill: null,
  createdBy: { kind: "user", userId: ids.user, label: "Test User" },
  createdAt: at,
  updatedAt: at,
};

export const devicesCapacity: DevicesCapacity = {
  devices: [
    {
      id: ids.device,
      name: "Mac mini",
      online: true,
      agentVersion: "0.4.0",
      cm: { version: "0.20.0" },
      classes: {
        producer: { slots: 1, busy: 0 },
        render: { slots: 1, busy: 0 },
        tool: { slots: 1, busy: 1 },
      },
      running: [{ jobId: ids.job, runId: ids.studioRun, label: "cm analyze", startedAt: at }],
    },
  ],
  queued: { producer: 0, render: 0, tool: 3 },
};
