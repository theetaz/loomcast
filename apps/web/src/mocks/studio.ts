import {
  type ActorRef,
  type Asset,
  emptyStudioPipeline,
  isActiveStudioRunStatus,
  type StudioArtifact,
  type StudioArtifactDetail,
  type StudioComment,
  type StudioNote,
  type StudioProject,
  type StudioProjectDetail,
  type StudioRun,
  type StudioRunSummary,
  type StudioSource,
  type StudioStage,
  type StudioStageReview,
  studioPipelineStage,
} from "@loomcast/contracts";

// Fixtures for Studio > Projects, written from the spec (section 7) before the API serves them.
// Fixed ids keep tests readable; every row follows `@loomcast/contracts`. The MSW handlers that
// serve them live beside the pages that use them.

/** The studio rows of every workspace, as the mock API keeps them. */
export interface MockStudio {
  projects: StudioProject[];
  sources: StudioSource[];
  runs: StudioRun[];
  /** With their text; the routes leave it out except `studio.artifacts.get`. */
  artifacts: StudioArtifactDetail[];
  notes: StudioNote[];
  comments: StudioComment[];
  /** Stage reviews; none unless a test or the demo adds them. */
  reviews?: StudioStageReview[];
  /** The last log lines of each run, by run id, for "Details". */
  runLogs: Record<string, string[]>;
}

/** The fixed ids of `studioSeed`. */
export const STUDIO_MOCK_IDS = {
  tunnel: "5d1f0a2b-3c4d-4e5f-8a6b-7c8d9e0f1a01",
  b2: "5d1f0a2b-3c4d-4e5f-8a6b-7c8d9e0f1a02",
  gears: "5d1f0a2b-3c4d-4e5f-8a6b-7c8d9e0f1a03",
  archived: "5d1f0a2b-3c4d-4e5f-8a6b-7c8d9e0f1a04",
  tunnelReel: "6e2a1b3c-4d5e-4f60-9b7c-8d9e0f1a2b01",
  tunnelUpload: "6e2a1b3c-4d5e-4f60-9b7c-8d9e0f1a2b02",
  b2Reel: "6e2a1b3c-4d5e-4f60-9b7c-8d9e0f1a2b03",
  gearsReel: "6e2a1b3c-4d5e-4f60-9b7c-8d9e0f1a2b04",
  analyzeRunning: "7f3b2c4d-5e6f-4071-ac8d-9e0f1a2b3c01",
  decodeDone: "7f3b2c4d-5e6f-4071-ac8d-9e0f1a2b3c02",
  downloadFailed: "7f3b2c4d-5e6f-4071-ac8d-9e0f1a2b3c03",
  analyzeDone: "7f3b2c4d-5e6f-4071-ac8d-9e0f1a2b3c04",
  decodeCancelled: "7f3b2c4d-5e6f-4071-ac8d-9e0f1a2b3c05",
  analyzeRecorded: "7f3b2c4d-5e6f-4071-ac8d-9e0f1a2b3c06",
  decodeQueued: "7f3b2c4d-5e6f-4071-ac8d-9e0f1a2b3c07",
  decodePhase: "7f3b2c4d-5e6f-4071-ac8d-9e0f1a2b3c08",
  note: "802c3d4e-5f60-4182-bd9e-0f1a2b3c4d01",
  agentNote: "802c3d4e-5f60-4182-bd9e-0f1a2b3c4d02",
  comment: "913d4e5f-6071-4293-8eaf-1a2b3c4d5e01",
  agentComment: "913d4e5f-6071-4293-8eaf-1a2b3c4d5e02",
  resolvedComment: "913d4e5f-6071-4293-8eaf-1a2b3c4d5e03",
  uploadedFile: "a24e5f60-7182-43a4-9fb0-2b3c4d5e6f01",
} as const;

const OWNER: ActorRef = { kind: "user", userId: null, label: "Nipun" };
const CLAUDE: ActorRef = { kind: "agent", userId: null, label: "Claude Code" };
const AGENT: ActorRef = { kind: "system", userId: null, label: "Studio Mac mini" };

function minutesAgo(minutes: number, now: number): string {
  return new Date(now - minutes * 60_000).toISOString();
}

function hexId(prefix: string, index: number): string {
  return `${prefix}${index.toString(16).padStart(12, "0")}`;
}

/** The fields a project card shows of a run. */
export function toStudioRunSummary(run: StudioRun): StudioRunSummary {
  return {
    id: run.id,
    studioProjectId: run.studioProjectId,
    sourceId: run.sourceId,
    stage: run.stage,
    tool: run.tool,
    toolLabel: run.toolLabel,
    executor: run.executor,
    status: run.status,
    progress: run.progress,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

/** An artifact as listed: without its text. */
export function withoutText({ text: _text, ...artifact }: StudioArtifactDetail): StudioArtifact {
  return artifact;
}

/** A pipeline whose stages have the given statuses and skills; the rest stay pending. */
export function mockPipeline(
  stages: Partial<Record<StudioStage["key"], Partial<StudioStage>>>,
): StudioStage[] {
  return emptyStudioPipeline().map((stage) => ({ ...stage, ...stages[stage.key] }));
}

export function mockStudioProject(
  overrides: Partial<StudioProject> & Pick<StudioProject, "id" | "workspaceId" | "title">,
): StudioProject {
  const pipeline = overrides.pipeline ?? emptyStudioPipeline();
  const at = overrides.updatedAt ?? new Date().toISOString();
  return {
    brief: null,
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
    counts: { sources: 0, runs: 0, activeRuns: 0, artifacts: 0, notes: 0, openComments: 0 },
    activeRun: null,
    createdVia: "ui",
    createdBy: null,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    ...overrides,
  };
}

export function mockStudioRun(
  overrides: Partial<StudioRun> &
    Pick<StudioRun, "id" | "studioProjectId" | "workspaceId" | "tool" | "status">,
): StudioRun {
  const at = overrides.createdAt ?? new Date().toISOString();
  const labels: Record<string, string> = {
    "cm.analyze": "Analyse",
    "cm.decode": "Decode",
    "cm.download": "Download",
  };
  return {
    kind: "tool",
    sourceId: null,
    stage: "research",
    toolLabel: labels[overrides.tool] ?? overrides.tool,
    args: {},
    executor: "agent",
    progress: null,
    summary: null,
    data: {},
    error: null,
    jobId: null,
    deviceId: null,
    device: null,
    skill: null,
    wait: null,
    attempt: 1,
    retryOf: null,
    parentRunId: null,
    warnings: [],
    requestedVia: "ui",
    requestedBy: OWNER,
    conversationId: null,
    artifactCount: 0,
    createdAt: at,
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

/** A ready `studio` asset for an image, video or file artifact. */
export function mockStudioAsset(
  overrides: Partial<Asset> & Pick<Asset, "id" | "workspaceId" | "filename" | "mime">,
): Asset {
  const at = overrides.createdAt ?? new Date().toISOString();
  return {
    itemId: null,
    kind: "studio",
    status: "ready",
    bytes: 182_000,
    sha256: "0".repeat(64),
    width: null,
    height: null,
    durationMs: null,
    probe: null,
    createdAt: at,
    finalizedAt: at,
    ...overrides,
  };
}

function artifact(
  overrides: Partial<StudioArtifactDetail> &
    Pick<StudioArtifactDetail, "id" | "studioProjectId" | "kind" | "role" | "title">,
): StudioArtifactDetail {
  const text = overrides.text ?? null;
  return {
    runId: null,
    sourceId: null,
    hasText: text !== null,
    textBytes: text === null ? null : new TextEncoder().encode(text).length,
    asset: null,
    origin: "run",
    pinned: false,
    position: 0,
    createdBy: AGENT,
    createdAt: new Date().toISOString(),
    text,
    ...overrides,
  };
}

const WORKFLOW_MD = `# Remake workflow

1. **Hook (0:00–0:03):** a question over the finished machine. "Do you know how a hole becomes a tunnel?"
2. **Rungs (0:03–1:05):** each problem shown failing on the machine, then the fix, then a re-test.
3. **Close:** "Congratulations! You have built a tunnel boring machine."

Tools: \`cm say\` for the voice, Blender for the cutaways, \`cm reel check\` before scheduling.`;

const VIDEO_MD = `# VIDEO.md

| Shot | Time | What | Made with |
|---|---|---|---|
| 1 | 0:00 | Cutter head close-up | 3D render |
| 2 | 0:03 | Soil face collapsing | 3D render |
| 3 | 0:07 | Filmed site footage | Filmed (unchecked) |

<script>alert("third-party text stays text")</script>`;

const TRANSCRIPT = `[0:00.0] Do you know how a hole becomes a tunnel?
[0:03.2] If you dig a hole sideways, you have a cave.
[0:06.8] But the roof falls in.`;

/**
 * Four projects in one workspace, covering what the pages draw: every run state (queued,
 * running with a fraction and with a phase only, succeeded, failed, cancelled, recorded by an
 * outside agent), every artifact kind, notes by a person and an agent, open and resolved
 * comments, a done project with a linked item and an archived one.
 */
export function studioSeed(workspaceId: string, now = Date.now()): MockStudio {
  const id = STUDIO_MOCK_IDS;
  const base = { workspaceId };

  const sources: StudioSource[] = [
    {
      id: id.tunnelReel,
      studioProjectId: id.tunnel,
      kind: "link",
      url: "https://www.instagram.com/reel/DAbcTunnel1/",
      platform: "instagram",
      assetId: null,
      itemId: null,
      kbEntryId: null,
      title: "@mildly.elsewhere",
      note: null,
      facts: { handle: "mildly.elsewhere", durationMs: 71_000, words: 182, scenes: 31 },
      createdAt: minutesAgo(180, now),
    },
    {
      id: id.tunnelUpload,
      studioProjectId: id.tunnel,
      kind: "upload",
      url: null,
      platform: null,
      assetId: hexId("b35f6071-8293-44b5-a0c1-", 1),
      itemId: null,
      kbEntryId: null,
      title: "site-footage.mp4",
      note: "Filmed at the launch shaft.",
      facts: {},
      createdAt: minutesAgo(120, now),
    },
    {
      id: id.b2Reel,
      studioProjectId: id.b2,
      kind: "link",
      url: "https://www.tiktok.com/@mildly.elsewhere/video/7300000000000000001",
      platform: "tiktok",
      assetId: null,
      itemId: null,
      kbEntryId: null,
      title: "@mildly.elsewhere",
      note: null,
      facts: {
        handle: "mildly.elsewhere",
        durationMs: 68_000,
        shots: 14,
        cutsPerMinute: 12.4,
        reviewed: false,
        hook: "Do you know how a plane hides from radar?",
        cmItem: "library/tiktok/mildly.elsewhere/7300000000000000001",
      },
      createdAt: minutesAgo(3 * 24 * 60, now),
    },
    {
      id: id.gearsReel,
      studioProjectId: id.gears,
      kind: "link",
      url: "https://youtu.be/abcdEFGHijk",
      platform: "youtube",
      assetId: null,
      itemId: null,
      kbEntryId: null,
      title: "How gears work",
      note: null,
      facts: {},
      createdAt: minutesAgo(9 * 24 * 60, now),
    },
  ];

  const runs: StudioRun[] = [
    mockStudioRun({
      ...base,
      id: id.analyzeRunning,
      studioProjectId: id.tunnel,
      sourceId: id.tunnelReel,
      tool: "cm.analyze",
      status: "running",
      progress: { phase: "breakdown", done: 5, total: 8, fraction: 0.62 },
      jobId: hexId("c4607182-93a4-45c6-b1d2-", 1),
      deviceId: hexId("d5718293-a4b5-46d7-82e3-", 1),
      createdAt: minutesAgo(6, now),
      startedAt: minutesAgo(5, now),
    }),
    mockStudioRun({
      ...base,
      id: id.decodeDone,
      studioProjectId: id.tunnel,
      sourceId: id.tunnelReel,
      tool: "cm.decode",
      status: "succeeded",
      summary: "Decoded 71 s: 182 words, 31 scenes, 24 frames.",
      data: { durationMs: 71_000, words: 182, scenes: 31, frames: 24, language: "en" },
      artifactCount: 4,
      createdAt: minutesAgo(170, now),
      startedAt: minutesAgo(169, now),
      finishedAt: minutesAgo(168, now),
    }),
    mockStudioRun({
      ...base,
      id: id.downloadFailed,
      studioProjectId: id.tunnel,
      sourceId: id.tunnelReel,
      tool: "cm.download",
      status: "failed",
      error: {
        code: "login_required",
        message:
          "Instagram asks for a login to download this reel. Run it on the Mac and record it.",
        retryable: false,
      },
      createdAt: minutesAgo(175, now),
      startedAt: minutesAgo(175, now),
      finishedAt: minutesAgo(174, now),
    }),
    mockStudioRun({
      ...base,
      id: id.decodeQueued,
      studioProjectId: id.tunnel,
      sourceId: id.tunnelUpload,
      tool: "cm.decode",
      status: "queued",
      createdAt: minutesAgo(2, now),
    }),
    mockStudioRun({
      ...base,
      id: id.decodePhase,
      studioProjectId: id.b2,
      sourceId: id.b2Reel,
      tool: "cm.decode",
      status: "running",
      progress: { phase: "transcribe", done: 2, total: 5 },
      requestedVia: "chat",
      createdAt: minutesAgo(3, now),
      startedAt: minutesAgo(3, now),
    }),
    mockStudioRun({
      ...base,
      id: id.analyzeDone,
      studioProjectId: id.b2,
      sourceId: id.b2Reel,
      tool: "cm.analyze",
      status: "succeeded",
      summary: "cm analyze finished: 14 shots, 68 s.",
      data: {
        shots: 14,
        durationMs: 68_000,
        reviewed: false,
        cutsPerMinute: 12.4,
        hook: "Do you know how a plane hides from radar?",
        cmItem: "library/tiktok/mildly.elsewhere/7300000000000000001",
      },
      artifactCount: 5,
      createdAt: minutesAgo(3 * 24 * 60 - 10, now),
      startedAt: minutesAgo(3 * 24 * 60 - 11, now),
      finishedAt: minutesAgo(3 * 24 * 60 - 20, now),
    }),
    mockStudioRun({
      ...base,
      id: id.decodeCancelled,
      studioProjectId: id.b2,
      sourceId: id.b2Reel,
      tool: "cm.decode",
      status: "cancelled",
      error: { code: "cancelled", message: "Cancelled by Nipun.", retryable: true },
      createdAt: minutesAgo(3 * 24 * 60 - 5, now),
      startedAt: minutesAgo(3 * 24 * 60 - 5, now),
      finishedAt: minutesAgo(3 * 24 * 60 - 6, now),
    }),
    mockStudioRun({
      ...base,
      id: id.analyzeRecorded,
      studioProjectId: id.gears,
      sourceId: id.gearsReel,
      tool: "cm.analyze",
      status: "succeeded",
      executor: "external",
      requestedVia: "mcp",
      requestedBy: CLAUDE,
      summary: "Analysed on the MacBook: 9 shots, 45 s.",
      data: { shots: 9, durationMs: 45_000, reviewed: true },
      artifactCount: 1,
      createdAt: minutesAgo(9 * 24 * 60, now),
      startedAt: minutesAgo(9 * 24 * 60, now),
      finishedAt: minutesAgo(9 * 24 * 60 - 4, now),
    }),
  ];

  const frames = Array.from({ length: 6 }, (_, index) =>
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", index + 1),
      studioProjectId: id.tunnel,
      runId: id.decodeDone,
      sourceId: id.tunnelReel,
      kind: "image",
      role: "decode.frames",
      title: `Frame ${index + 1}`,
      position: index,
      asset: mockStudioAsset({
        ...base,
        id: hexId("f7930415-c6d7-48f9-a405-", index + 1),
        filename: `frame-${String(index + 1).padStart(3, "0")}.jpg`,
        mime: "image/jpeg",
        width: 1080,
        height: 1920,
      }),
      createdAt: minutesAgo(168, now),
    }),
  );

  const artifacts: StudioArtifactDetail[] = [
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x101),
      studioProjectId: id.tunnel,
      runId: id.decodeDone,
      sourceId: id.tunnelReel,
      kind: "document",
      role: "decode.transcript",
      title: "Transcript",
      text: TRANSCRIPT,
      createdAt: minutesAgo(168, now),
    }),
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x102),
      studioProjectId: id.tunnel,
      runId: id.decodeDone,
      sourceId: id.tunnelReel,
      kind: "data",
      role: "decode.timeline",
      title: "Timeline",
      text: JSON.stringify({ durationMs: 71_000, scenes: [{ at: 0 }, { at: 3_200 }] }, null, 2),
      createdAt: minutesAgo(168, now),
    }),
    ...frames.slice(0, 2),
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x201),
      studioProjectId: id.b2,
      runId: id.analyzeDone,
      sourceId: id.b2Reel,
      kind: "document",
      role: "analysis.workflow",
      title: "Remake workflow",
      text: WORKFLOW_MD,
      pinned: true,
    }),
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x202),
      studioProjectId: id.b2,
      runId: id.analyzeDone,
      sourceId: id.b2Reel,
      kind: "document",
      role: "analysis.video",
      title: "VIDEO.md",
      text: VIDEO_MD,
    }),
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x203),
      studioProjectId: id.b2,
      runId: id.analyzeDone,
      sourceId: id.b2Reel,
      kind: "document",
      role: "analysis.script",
      title: "voiceover.txt",
      text: "Do you know how a plane hides from radar?",
    }),
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x204),
      studioProjectId: id.b2,
      runId: id.analyzeDone,
      sourceId: id.b2Reel,
      kind: "image",
      role: "analysis.storyboard",
      title: "Storyboard",
      asset: mockStudioAsset({
        ...base,
        id: hexId("f7930415-c6d7-48f9-a405-", 0x204),
        filename: "storyboard.jpg",
        mime: "image/jpeg",
        width: 1600,
        height: 2400,
      }),
    }),
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x205),
      studioProjectId: id.b2,
      runId: id.analyzeDone,
      sourceId: id.b2Reel,
      kind: "data",
      role: "analysis.workflow-data",
      title: "workflow.json",
      text: JSON.stringify({ shots: 14, reviewed: false }, null, 2),
    }),
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x301),
      studioProjectId: id.gears,
      runId: id.analyzeRecorded,
      sourceId: id.gearsReel,
      kind: "document",
      role: "analysis.report",
      title: "report.md",
      text: "# Report\n\nNine shots, all screen recordings.",
      origin: "agent",
      createdBy: CLAUDE,
    }),
    artifact({
      id: id.uploadedFile,
      studioProjectId: id.tunnel,
      kind: "audio",
      role: "upload",
      title: "Scratch voice-over",
      origin: "upload",
      createdBy: OWNER,
      asset: mockStudioAsset({
        ...base,
        id: hexId("f7930415-c6d7-48f9-a405-", 0x401),
        filename: "scratch-vo.m4a",
        mime: "audio/x-m4a",
        bytes: 1_240_000,
        durationMs: 64_000,
      }),
      createdAt: minutesAgo(90, now),
    }),
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x402),
      studioProjectId: id.tunnel,
      kind: "video",
      role: "upload",
      title: "Cutter head test render",
      origin: "upload",
      createdBy: OWNER,
      asset: mockStudioAsset({
        ...base,
        id: hexId("f7930415-c6d7-48f9-a405-", 0x402),
        filename: "cutter-head.mp4",
        mime: "video/mp4",
        bytes: 12_400_000,
        width: 1080,
        height: 1920,
        durationMs: 8_000,
      }),
      createdAt: minutesAgo(80, now),
    }),
    artifact({
      id: hexId("e6829304-b5c6-47e8-93f4-", 0x403),
      studioProjectId: id.tunnel,
      kind: "file",
      role: "upload",
      title: "Sources list",
      origin: "upload",
      createdBy: OWNER,
      asset: mockStudioAsset({
        ...base,
        id: hexId("f7930415-c6d7-48f9-a405-", 0x403),
        filename: "sources.txt",
        mime: "text/plain",
        bytes: 2_100,
      }),
      createdAt: minutesAgo(70, now),
    }),
  ];

  const notes: StudioNote[] = [
    {
      id: id.note,
      studioProjectId: id.tunnel,
      title: "Hook options",
      bodyMd: "- Do you know how a hole becomes a tunnel?\n- What stops the roof falling in?",
      pinned: true,
      author: OWNER,
      createdAt: minutesAgo(100, now),
      updatedAt: minutesAgo(40, now),
    },
    {
      id: id.agentNote,
      studioProjectId: id.b2,
      title: "What makes it work",
      bodyMd: "The hook is a question; every rung shows the failure on the machine first.",
      pinned: false,
      author: CLAUDE,
      createdAt: minutesAgo(3 * 24 * 60 - 30, now),
      updatedAt: minutesAgo(3 * 24 * 60 - 30, now),
    },
  ];

  const comments: StudioComment[] = [
    {
      id: id.comment,
      studioProjectId: id.tunnel,
      target: { type: "artifact", id: hexId("e6829304-b5c6-47e8-93f4-", 0x101) },
      body: "The hook is the question. Keep it.",
      author: OWNER,
      resolvedAt: null,
      createdAt: minutesAgo(120, now),
    },
    {
      id: id.agentComment,
      studioProjectId: id.tunnel,
      target: { type: "run", id: id.decodeDone },
      body: "Shots 3 and 7 are filmed, not AI.",
      author: CLAUDE,
      resolvedAt: null,
      createdAt: minutesAgo(60, now),
    },
    {
      id: id.resolvedComment,
      studioProjectId: id.tunnel,
      target: { type: "stage", id: "research" },
      body: "Add a second reference.",
      author: OWNER,
      resolvedAt: minutesAgo(30, now),
      createdAt: minutesAgo(150, now),
    },
  ];

  const runLogs: Record<string, string[]> = {
    [id.downloadFailed]: [
      "yt-dlp: [instagram] DAbcTunnel1: Requested content is not available",
      "yt-dlp: ERROR: login required",
      "cm: download failed: login_required",
    ],
  };

  const countsFor = (projectId: string) => {
    const projectRuns = runs.filter((run) => run.studioProjectId === projectId);
    return {
      sources: sources.filter((source) => source.studioProjectId === projectId).length,
      runs: projectRuns.length,
      activeRuns: projectRuns.filter((run) => isActiveStudioRunStatus(run.status)).length,
      artifacts: artifacts.filter((entry) => entry.studioProjectId === projectId).length,
      notes: notes.filter((note) => note.studioProjectId === projectId).length,
      openComments: comments.filter(
        (comment) => comment.studioProjectId === projectId && comment.resolvedAt === null,
      ).length,
    };
  };
  const activeRunOf = (projectId: string) => {
    const active = runs
      .filter((run) => run.studioProjectId === projectId && isActiveStudioRunStatus(run.status))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return active ? toStudioRunSummary(active) : null;
  };

  const projects: StudioProject[] = [
    mockStudioProject({
      ...base,
      id: id.tunnel,
      title: "How a hole becomes a tunnel",
      brief: "Build Ladder reel on tunnel boring machines: each rung fails on the machine first.",
      pipeline: mockPipeline({
        idea: { status: "done", skill: { name: "ideate-content", version: 3 } },
        research: { status: "active", skill: { name: "reverse-engineer-post", version: 5 } },
        script: { skill: { name: "build-ladder", version: 7 } },
        voice: { skill: { name: "voiceover", version: 4 } },
        visuals: { skill: { name: "unfolded-explainer-reel", version: 12 } },
      }),
      recipe: { name: "unfolded-explainer-reel", version: null },
      counts: countsFor(id.tunnel),
      activeRun: activeRunOf(id.tunnel),
      createdBy: null,
      createdAt: minutesAgo(200, now),
      updatedAt: minutesAgo(4, now),
    }),
    mockStudioProject({
      ...base,
      id: id.b2,
      title: "B-2 Spirit build ladder",
      brief: "How a plane hides from radar, one problem at a time.",
      pipeline: mockPipeline({
        idea: { status: "done" },
        research: { status: "done", skill: { name: "reverse-engineer-post", version: 5 } },
        script: { status: "done", skill: { name: "build-ladder", version: 7 } },
        voice: { status: "done" },
        visuals: { status: "done" },
        render: { status: "done" },
        checks: { status: "failed", error: "Caption runs into the safe area at 0:41." },
      }),
      createdVia: "mcp",
      counts: countsFor(id.b2),
      activeRun: activeRunOf(id.b2),
      createdAt: minutesAgo(4 * 24 * 60, now),
      updatedAt: minutesAgo(2 * 60, now),
    }),
    mockStudioProject({
      ...base,
      id: id.gears,
      title: "Why gears have odd teeth",
      status: "done",
      pipeline: emptyStudioPipeline().map((stage) => ({
        ...stage,
        status: stage.key === "visuals" ? "skipped" : "done",
        statusSource: "reported",
        tool: stage.key === "voice" ? "cm say" : null,
      })),
      format: "reel",
      localPath: "brands/unfolded/content/2026-11-20-gears",
      counts: countsFor(id.gears),
      createdAt: minutesAgo(10 * 24 * 60, now),
      updatedAt: minutesAgo(6 * 24 * 60, now),
    }),
    mockStudioProject({
      ...base,
      id: id.archived,
      title: "Old idea: how locks work",
      brief: "Parked.",
      status: "archived",
      archivedAt: minutesAgo(20 * 24 * 60, now),
      createdAt: minutesAgo(30 * 24 * 60, now),
      updatedAt: minutesAgo(20 * 24 * 60, now),
    }),
  ];

  return { projects, sources, runs, artifacts, notes, comments, runLogs };
}

/** `GET /api/studio/projects/:id` from the mock rows, or undefined for an unknown project. */
export function studioProjectDetail(
  studio: MockStudio,
  studioProjectId: string,
): Omit<StudioProjectDetail, "items"> | undefined {
  const project = studio.projects.find((entry) => entry.id === studioProjectId);
  if (project === undefined) return undefined;
  const mine = <T extends { studioProjectId: string }>(rows: T[]) =>
    rows.filter((row) => row.studioProjectId === studioProjectId);
  return {
    project,
    sources: mine(studio.sources),
    runs: mine(studio.runs).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    artifacts: mine(studio.artifacts)
      .map(withoutText)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.position - b.position),
    notes: mine(studio.notes),
    comments: mine(studio.comments).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    reviews: mine(studio.reviews ?? []).sort(
      (a, b) => b.requestedAt.localeCompare(a.requestedAt) || b.round - a.round,
    ),
  };
}

/**
 * The demo's stage review: the tunnel project's script waits for the owner, with a storyboard of
 * its beats (stills from the decode frames) and an earlier round that asked for changes.
 */
export function studioReviewDemo(now: number): {
  storyboard: StudioArtifactDetail;
  reviews: StudioStageReview[];
} {
  const id = STUDIO_MOCK_IDS;
  const frame = (index: number) => hexId("e6829304-b5c6-47e8-93f4-", index);
  const storyboardId = "a24e5f60-7182-43a4-9fb0-2b3c4d5e6f10";
  const lines = [
    ["Do you know how a hole becomes a tunnel?", "HOLE → TUNNEL", "Finished tunnel, lights on"],
    ["If you dig a hole sideways, you have a cave.", "A CAVE", "Shovel bites into a hillside"],
    ["But the roof falls in.", "", "Cave roof collapses in dust"],
    ["So you hold it up with a steel ring.", "STEEL RING", "Ring slides in behind the face"],
    ["Now it holds, but digging by hand is slow.", "TOO SLOW", "Time-lapse of one man digging"],
    ["So you add a spinning cutter head.", "CUTTER HEAD", "Cutter head spins up, sparks"],
  ];
  const beats = lines.map(([vo, caption, shot], index) => ({
    id: `b${index + 1}`,
    t0: index * 5,
    t1: index * 5 + (index === 0 ? 3.5 : 5),
    vo,
    caption,
    shot,
    camera: index % 2 === 0 ? "Low angle, 24mm, slow push in" : "Side cutaway, 50mm, locked off",
    environment: index === 0 ? "Finished tunnel, sodium lights" : "Hillside at noon, dusty",
    fx: index === 2 ? "Rumble, debris hits" : "Dirt thud",
    ...(index < 2 ? { refImageArtifactId: frame(index + 1) } : {}),
    ...(index % 2 === 0 ? { sketchImageArtifactId: frame(2) } : {}),
  }));
  const text = JSON.stringify(
    { version: 1, title: "Tunnel boring, beat by beat", aspect: "9:16", beats },
    null,
    2,
  );
  const storyboard = artifact({
    id: storyboardId,
    studioProjectId: id.tunnel,
    kind: "data",
    role: "storyboard",
    title: "Storyboard v2",
    text,
    origin: "agent",
    createdBy: CLAUDE,
    createdAt: minutesAgo(12, now),
  });
  const base = {
    studioProjectId: id.tunnel,
    stage: "script" as const,
    requestedBy: CLAUDE,
  };
  return {
    storyboard,
    reviews: [
      {
        ...base,
        id: "b35f6071-8293-44b5-a0c1-3c4d5e6f7a02",
        round: 2,
        state: "requested",
        summary:
          "Script v2 and the storyboard. The hook is now the question over the finished tunnel.\n\n- **Check:** is beat 3 (the collapse) clear without a caption?\n- Six beats, 28 s.",
        artifactIds: [hexId("e6829304-b5c6-47e8-93f4-", 0x101), storyboardId],
        requestedAt: minutesAgo(10, now),
        decidedBy: null,
        decidedAt: null,
        decisionNote: null,
      },
      {
        ...base,
        id: "b35f6071-8293-44b5-a0c1-3c4d5e6f7a01",
        round: 1,
        state: "changes_requested",
        summary: "Script v1 and a first storyboard.",
        artifactIds: [storyboardId],
        requestedAt: minutesAgo(90, now),
        decidedBy: OWNER,
        decidedAt: minutesAgo(60, now),
        decisionNote: "The hook is too slow; open on the finished tunnel.",
      },
    ],
  };
}
