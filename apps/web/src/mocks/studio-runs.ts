import {
  type ActorRef,
  type DeviceCapacity,
  type DevicesCapacity,
  STUDIO_ERROR_KINDS,
  STUDIO_REVIEW_LABEL,
  STUDIO_REVIEW_TOOL,
  STUDIO_SCRIPT_DRAFT_ROLE,
  STUDIO_SCRIPT_FINAL_ROLE,
  STUDIO_SKILL_TOOL,
  STUDIO_WAIT_REASONS,
  type StudioArtifactDetail,
  type StudioErrorKind,
  type StudioRun,
  type StudioRunDevice,
  type StudioRunWait,
  type StudioWaitReason,
} from "@loomcast/contracts";
import { mockStudioRun, STUDIO_MOCK_IDS } from "./studio";

// Fixtures for the phase 2 run rows, the Studio Macs strip and the Script card, written from the
// spec (sections 3a to 3d and 4c) before the API serves them. They build on `studioSeed`'s ids:
// the runs sit on the B-2 project and its reel, after its succeeded analysis. No handlers here;
// the pages that use them register their own.

/** The fixed ids of these fixtures. */
export const STUDIO_RUN_MOCK_IDS = {
  macMini: "a35f6071-8293-44b5-8c1d-3e4f5a6b7c01",
  macBook: "a35f6071-8293-44b5-8c1d-3e4f5a6b7c02",
  review: "b4607182-93a4-45c6-9d2e-4f5a6b7c8d01",
  reviewDone: "b4607182-93a4-45c6-9d2e-4f5a6b7c8d02",
  skillRun: "b4607182-93a4-45c6-9d2e-4f5a6b7c8d03",
  withWarnings: "b4607182-93a4-45c6-9d2e-4f5a6b7c8d04",
  scriptV1: "c5718293-a4b5-46d7-8e3f-5a6b7c8d9e01",
  scriptV2: "c5718293-a4b5-46d7-8e3f-5a6b7c8d9e02",
  scriptV3: "c5718293-a4b5-46d7-8e3f-5a6b7c8d9e03",
  scriptFinal: "c5718293-a4b5-46d7-8e3f-5a6b7c8d9e04",
} as const;

/** The project, source and analysis run these fixtures hang off (`studioSeed`'s B-2 project). */
const PROJECT = STUDIO_MOCK_IDS.b2;
const SOURCE = STUDIO_MOCK_IDS.b2Reel;
const ANALYSIS = STUDIO_MOCK_IDS.analyzeDone;
const CM_ITEM = "library/tiktok/mildly.elsewhere/7300000000000000001";

const OWNER: ActorRef = { kind: "user", userId: null, label: "Nipun" };
const CLAUDE: ActorRef = { kind: "agent", userId: null, label: "Claude Code" };

export const MOCK_MAC_MINI: StudioRunDevice = {
  id: STUDIO_RUN_MOCK_IDS.macMini,
  name: "Mac mini",
  online: true,
};
export const MOCK_MACBOOK: StudioRunDevice = {
  id: STUDIO_RUN_MOCK_IDS.macBook,
  name: "MacBook Pro",
  online: true,
};

function minutesAgo(minutes: number, now: number): string {
  return new Date(now - minutes * 60_000).toISOString();
}

function minutesFromNow(minutes: number, now: number): string {
  return new Date(now + minutes * 60_000).toISOString();
}

function hexId(prefix: string, index: number): string {
  return `${prefix}${index.toString(16).padStart(12, "0")}`;
}

/** The wait each reason carries, as the row of section 3a words it. */
export function mockRunWait(reason: StudioWaitReason, now = Date.now()): StudioRunWait {
  switch (reason) {
    case "no_agent":
    case "no_capable_agent":
      return { reason };
    case "busy":
      return { reason, ahead: 2 };
    case "device_offline":
      return { reason, deviceId: MOCK_MAC_MINI.id, deviceName: MOCK_MAC_MINI.name };
    case "device_busy":
      return { reason, deviceId: MOCK_MAC_MINI.id, deviceName: MOCK_MAC_MINI.name, ahead: 1 };
    case "backoff":
      return { reason, retryAt: minutesFromNow(12, now) };
  }
}

/**
 * One queued `cm.analyze` run per wait reason. `backoff` is attempt 2 after a rate limit; the
 * `device_*` reasons are eye reviews tied to the Mac mini.
 */
export function mockWaitingRuns(
  workspaceId: string,
  now = Date.now(),
): Record<StudioWaitReason, StudioRun> {
  const entries = STUDIO_WAIT_REASONS.map((reason, index) => {
    const tiedToMac = reason === "device_offline" || reason === "device_busy";
    const run = mockStudioRun({
      id: hexId("d6829304-b5c6-47e8-9f40-", 0x100 + index),
      studioProjectId: PROJECT,
      workspaceId,
      sourceId: SOURCE,
      tool: tiedToMac ? STUDIO_REVIEW_TOOL : "cm.analyze",
      toolLabel: tiedToMac ? STUDIO_REVIEW_LABEL : "Analyse",
      kind: tiedToMac ? "review" : "tool",
      parentRunId: tiedToMac ? ANALYSIS : null,
      status: "queued",
      wait: mockRunWait(reason, now),
      attempt: reason === "backoff" ? 2 : 1,
      error:
        reason === "backoff"
          ? { code: "rate_limited", message: "Instagram answered 429.", retryable: true }
          : null,
      requestedBy: OWNER,
      createdAt: minutesAgo(5 + index, now),
    });
    return [reason, run] as const;
  });
  return Object.fromEntries(entries) as Record<StudioWaitReason, StudioRun>;
}

/** The message `cm` (or the agent) gives for each error kind, as a failed row shows it. */
const ERROR_MESSAGES: Record<StudioErrorKind, string> = {
  login_required: "Instagram shows a login wall for this post.",
  private_or_removed: "The post is private or was removed.",
  geo_blocked: "The post is not available in this country.",
  rate_limited: "Instagram answered 429 three times.",
  network: "The connection was reset while downloading.",
  too_long: "The video is 22 minutes long; the limit is 15.",
  too_large: "The video is 740 MB; the limit is 500 MB.",
  unsupported_link: "This is not a link to one post.",
  engine_missing: "The breakdown engine is not set up (cm analyze setup).",
  item_busy: "Another run is using this post.",
  analysis_missing: "This Mac no longer has the analysis.",
  timeout: "Stopped after 30 min.",
  agent_lost: "The studio Mac stopped answering.",
  upload_failed: "The object store refused an output.",
  output_missing: "breakdown.json was not written.",
  cm_failed: "panic: runtime error: index out of range [3] with length 3",
};

/** One failed run per error kind, each on the Mac mini; `output_missing` kept 3 outputs. */
export function mockFailedRuns(
  workspaceId: string,
  now = Date.now(),
): Record<StudioErrorKind, StudioRun> {
  const entries = STUDIO_ERROR_KINDS.map((kind, index) => {
    const review = kind === "analysis_missing";
    const run = mockStudioRun({
      id: hexId("d6829304-b5c6-47e8-9f40-", 0x200 + index),
      studioProjectId: PROJECT,
      workspaceId,
      sourceId: SOURCE,
      tool: review ? STUDIO_REVIEW_TOOL : "cm.analyze",
      toolLabel: review ? STUDIO_REVIEW_LABEL : "Analyse",
      kind: review ? "review" : "tool",
      parentRunId: review ? ANALYSIS : null,
      status: "failed",
      error: {
        code: kind,
        message: ERROR_MESSAGES[kind],
        retryable: kind === "network" || kind === "item_busy" || kind === "agent_lost",
      },
      attempt: kind === "rate_limited" ? 3 : 1,
      deviceId: MOCK_MAC_MINI.id,
      device: MOCK_MAC_MINI,
      artifactCount: kind === "output_missing" ? 3 : 0,
      requestedBy: OWNER,
      createdAt: minutesAgo(60 + index, now),
      startedAt: minutesAgo(59 + index, now),
      finishedAt: minutesAgo(58 + index, now),
    });
    return [kind, run] as const;
  });
  return Object.fromEntries(entries) as Record<StudioErrorKind, StudioRun>;
}

/** The eye review of the B-2 analysis, running on the Mac mini: "shot 6 of 14". */
export function mockReviewRun(workspaceId: string, now = Date.now()): StudioRun {
  return mockStudioRun({
    id: STUDIO_RUN_MOCK_IDS.review,
    studioProjectId: PROJECT,
    workspaceId,
    sourceId: SOURCE,
    kind: "review",
    tool: STUDIO_REVIEW_TOOL,
    toolLabel: STUDIO_REVIEW_LABEL,
    parentRunId: ANALYSIS,
    status: "running",
    progress: { phase: "review", done: 6, total: 14, fraction: 6 / 14 },
    deviceId: MOCK_MAC_MINI.id,
    device: MOCK_MAC_MINI,
    requestedBy: OWNER,
    createdAt: minutesAgo(2, now),
    startedAt: minutesAgo(2, now),
  });
}

/** A succeeded review: "Checked by eye · 3 of 14 shots changed · Mac mini". */
export function mockReviewDoneRun(workspaceId: string, now = Date.now()): StudioRun {
  return mockStudioRun({
    id: STUDIO_RUN_MOCK_IDS.reviewDone,
    studioProjectId: PROJECT,
    workspaceId,
    sourceId: SOURCE,
    kind: "review",
    tool: STUDIO_REVIEW_TOOL,
    toolLabel: STUDIO_REVIEW_LABEL,
    parentRunId: ANALYSIS,
    status: "succeeded",
    summary: "Checked by eye: 3 of 14 shots changed.",
    data: {
      reviewed: true,
      shots: 14,
      changedShots: 3,
      madeWith: { "3d_render": 9, filmed: 4, screen_recording: 1 },
      reviewOf: ANALYSIS,
      cmItem: CM_ITEM,
    },
    deviceId: MOCK_MAC_MINI.id,
    device: MOCK_MAC_MINI,
    artifactCount: 5,
    requestedBy: OWNER,
    createdAt: minutesAgo(40, now),
    startedAt: minutesAgo(39, now),
    finishedAt: minutesAgo(33, now),
  });
}

/** A `build-ladder` script run on the Mac mini, asked for in Chat, that wrote Script v3. */
export function mockSkillRun(workspaceId: string, now = Date.now()): StudioRun {
  return mockStudioRun({
    id: STUDIO_RUN_MOCK_IDS.skillRun,
    studioProjectId: PROJECT,
    workspaceId,
    sourceId: null,
    stage: "script",
    kind: "skill",
    tool: STUDIO_SKILL_TOOL,
    toolLabel: "build-ladder",
    skill: { name: "build-ladder", version: 7 },
    args: { instruction: "Make the hook a question." },
    status: "succeeded",
    summary: "Wrote Script v3 from the cm analyze breakdown.",
    data: { scriptArtifactId: STUDIO_RUN_MOCK_IDS.scriptV3 },
    deviceId: MOCK_MAC_MINI.id,
    device: MOCK_MAC_MINI,
    artifactCount: 1,
    requestedVia: "chat",
    requestedBy: CLAUDE,
    createdAt: minutesAgo(4, now),
    startedAt: minutesAgo(4, now),
    finishedAt: minutesAgo(2, now),
  });
}

/** A succeeded analysis with two warnings ("2 warnings", amber). */
export function mockRunWithWarnings(workspaceId: string, now = Date.now()): StudioRun {
  return mockStudioRun({
    id: STUDIO_RUN_MOCK_IDS.withWarnings,
    studioProjectId: PROJECT,
    workspaceId,
    sourceId: SOURCE,
    tool: "cm.analyze",
    status: "succeeded",
    summary: "cm analyze finished: 14 shots, 68 s.",
    data: {
      shots: 14,
      durationMs: 68_000,
      cmItem: CM_ITEM,
      warnings: [
        { code: "stems_failed", message: "Splitting voice and music failed; the mix was kept." },
        { code: "ocr_failed", message: "On-screen text could not be read." },
      ],
    },
    warnings: [
      { code: "stems_failed", message: "Splitting voice and music failed; the mix was kept." },
      { code: "ocr_failed", message: "On-screen text could not be read." },
    ],
    deviceId: MOCK_MAC_MINI.id,
    device: MOCK_MAC_MINI,
    artifactCount: 4,
    requestedBy: OWNER,
    createdAt: minutesAgo(90, now),
    startedAt: minutesAgo(90, now),
    finishedAt: minutesAgo(89, now),
  });
}

/** One device's load; an offline device has no slots in use and runs nothing. */
export function mockDeviceCapacity(
  overrides: Partial<DeviceCapacity> & Pick<DeviceCapacity, "id" | "name">,
): DeviceCapacity {
  return {
    online: true,
    agentVersion: "0.4.0",
    cm: { version: "0.20.0" },
    classes: {
      producer: { slots: 1, busy: 0 },
      render: { slots: 1, busy: 0 },
      tool: { slots: 1, busy: 0 },
    },
    running: [],
    ...overrides,
  };
}

/** The Studio Macs strip with no device, one busy Mac, and two Macs (one without cm). */
export function mockDevicesCapacity(now = Date.now()): {
  none: DevicesCapacity;
  one: DevicesCapacity;
  two: DevicesCapacity;
} {
  const miniBusy = mockDeviceCapacity({
    id: MOCK_MAC_MINI.id,
    name: MOCK_MAC_MINI.name,
    classes: {
      producer: { slots: 1, busy: 1 },
      render: { slots: 1, busy: 0 },
      tool: { slots: 1, busy: 1 },
    },
    running: [
      {
        jobId: hexId("e7930415-c6d7-48f9-a051-", 1),
        runId: ANALYSIS,
        label: "cm analyze",
        startedAt: minutesAgo(1, now),
      },
      {
        jobId: hexId("e7930415-c6d7-48f9-a051-", 2),
        runId: STUDIO_RUN_MOCK_IDS.review,
        label: STUDIO_REVIEW_LABEL,
        startedAt: minutesAgo(2, now),
      },
    ],
  });
  const book = mockDeviceCapacity({
    id: MOCK_MACBOOK.id,
    name: MOCK_MACBOOK.name,
    agentVersion: "0.3.2",
    cm: null,
  });
  return {
    none: { devices: [], queued: { producer: 0, render: 0, tool: 0 } },
    one: { devices: [miniBusy], queued: { producer: 0, render: 0, tool: 3 } },
    two: { devices: [miniBusy, book], queued: { producer: 1, render: 0, tool: 2 } },
  };
}

const SCRIPT_V1 = `01  If you dig a hole sideways, you have a cave.
02  But the roof falls in.
03  So you push a steel ring in behind the cutter.`;

const SCRIPT_V2 = `${SCRIPT_V1}
04  Now it holds, but the soil floods in at the face.`;

const SCRIPT_V3 = `01  Do you know how a hole becomes a tunnel?
02  If you dig a hole sideways, you have a cave.
03  But the roof falls in.
04  So you push a steel ring in behind the cutter.
05  Now it holds, but the soil floods in at the face.`;

function scriptArtifact(
  overrides: Partial<StudioArtifactDetail> &
    Pick<StudioArtifactDetail, "id" | "position" | "title" | "text">,
  now: number,
): StudioArtifactDetail {
  const text = overrides.text ?? "";
  return {
    studioProjectId: PROJECT,
    runId: null,
    sourceId: null,
    kind: "document",
    role: STUDIO_SCRIPT_DRAFT_ROLE,
    hasText: true,
    textBytes: new TextEncoder().encode(text).length,
    asset: null,
    origin: "user",
    pinned: false,
    createdBy: OWNER,
    createdAt: minutesAgo(30 - overrides.position * 10, now),
    ...overrides,
  };
}

/**
 * The B-2 project's script: v1 by the skill run, v2 edited by the owner, v3 by the skill run from
 * Chat, and v3 marked final (a pinned `script.final` copy).
 */
export function mockScriptArtifacts(now = Date.now()): StudioArtifactDetail[] {
  return [
    scriptArtifact(
      {
        id: STUDIO_RUN_MOCK_IDS.scriptV1,
        position: 0,
        title: "Script v1",
        text: SCRIPT_V1,
        origin: "run",
        runId: STUDIO_RUN_MOCK_IDS.skillRun,
        createdBy: CLAUDE,
      },
      now,
    ),
    scriptArtifact(
      { id: STUDIO_RUN_MOCK_IDS.scriptV2, position: 1, title: "Script v2", text: SCRIPT_V2 },
      now,
    ),
    scriptArtifact(
      {
        id: STUDIO_RUN_MOCK_IDS.scriptV3,
        position: 2,
        title: "Script v3",
        text: SCRIPT_V3,
        origin: "run",
        runId: STUDIO_RUN_MOCK_IDS.skillRun,
        createdBy: CLAUDE,
      },
      now,
    ),
    scriptArtifact(
      {
        id: STUDIO_RUN_MOCK_IDS.scriptFinal,
        position: 0,
        role: STUDIO_SCRIPT_FINAL_ROLE,
        title: "Script v3 (final)",
        text: SCRIPT_V3,
        pinned: true,
      },
      now,
    ),
  ];
}

/** Everything in this file for one workspace, to add to a `MockStudio`. */
export interface MockStudioRuns {
  waiting: Record<StudioWaitReason, StudioRun>;
  failed: Record<StudioErrorKind, StudioRun>;
  review: StudioRun;
  reviewDone: StudioRun;
  skill: StudioRun;
  withWarnings: StudioRun;
  scripts: StudioArtifactDetail[];
  capacity: { none: DevicesCapacity; one: DevicesCapacity; two: DevicesCapacity };
}

export function studioRunsSeed(workspaceId: string, now = Date.now()): MockStudioRuns {
  return {
    waiting: mockWaitingRuns(workspaceId, now),
    failed: mockFailedRuns(workspaceId, now),
    review: mockReviewRun(workspaceId, now),
    reviewDone: mockReviewDoneRun(workspaceId, now),
    skill: mockSkillRun(workspaceId, now),
    withWarnings: mockRunWithWarnings(workspaceId, now),
    scripts: mockScriptArtifacts(now),
    capacity: mockDevicesCapacity(now),
  };
}
