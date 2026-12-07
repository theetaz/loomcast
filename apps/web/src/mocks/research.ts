import {
  type JobError,
  type PostIntelFrame,
  type PostIntelShot,
  RESEARCH_BUDGETS,
  type ResearchEvent,
  type ResearchLandscape,
  type ResearchPage,
  type ResearchPageDetail,
  type ResearchPageHistory,
  type ResearchPageRef,
  type ResearchPageSchedule,
  type ResearchPlatform,
  type ResearchPost,
  type ResearchPostDetail,
  type ResearchScan,
  type ResearchScheduleCell,
  type ResearchTask,
  type ResearchUsage,
  researchProfileUrl,
  STUDIO_ERROR_KINDS,
  STUDIO_WAIT_REASONS,
  type StoredPostIntel,
  type StudioErrorKind,
  type StudioProjectResearch,
  type StudioWaitReason,
  type WorkspaceNiche,
} from "@loomcast/contracts";
import { MOCK_MAC_MINI, mockRunWait } from "./studio-runs";

// Fixtures for Research (spec 5b to 5i), written from the phase 3 contracts before the API serves
// them, for the shell, pages and activity (workstream D) and the posts and post page (E). Every
// page, post, task and scan state the screens word is here. No handlers: D writes
// `research-handlers.ts` from these.

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

/** The fixed ids of these fixtures. */
export const RESEARCH_MOCK_IDS = {
  owner: "e1f20314-2536-4748-8a9b-acbdcedf0001",
  report: "e1f20314-2536-4748-8a9b-acbdcedf0002",
  scanActive: "e1f20314-2536-4748-8a9b-acbdcedf0101",
  scanDone: "e1f20314-2536-4748-8a9b-acbdcedf0102",
  scanPartial: "e1f20314-2536-4748-8a9b-acbdcedf0103",
} as const;

function hexId(prefix: string, index: number): string {
  return `${prefix}${index.toString(16).padStart(12, "0")}`;
}
const pageId = (n: number) => hexId("f2031425-3647-4859-9aab-", n);
const postId = (n: number) => hexId("f3142536-4758-496a-8bbc-", n);
const taskId = (n: number) => hexId("f4253647-5869-4a7b-9ccd-", n);
const eventId = (n: number) => hexId("f5364758-697a-4b8c-adde-", n);

function minutesAgo(minutes: number, now: number): string {
  return new Date(now - minutes * 60_000).toISOString();
}
const daysAgo = (days: number, now: number) => minutesAgo(days * 24 * 60, now);

// ---------------------------------------------------------------------------------------------
// Niche

export function mockNiche(workspaceId: string, now = Date.now()): WorkspaceNiche {
  return {
    workspaceId,
    statement: "3D explainers of how machines work",
    keywords: ["how it works", "explained", "cutaway", "engineering"],
    topics: ["engines", "aircraft", "tunnels", "weapons"],
    audience: "Curious adults who like machines",
    exclusions: ["unboxing"],
    updatedBy: RESEARCH_MOCK_IDS.owner,
    updatedAt: daysAgo(3, now),
  };
}

/** A workspace that has not set its niche: the Landscape's empty state. */
export function mockEmptyNiche(workspaceId: string): WorkspaceNiche {
  return {
    workspaceId,
    statement: null,
    keywords: [],
    topics: [],
    audience: null,
    exclusions: [],
    updatedBy: null,
    updatedAt: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Pages

/** Which page shows which state of 5c and 5d. */
export type MockPageKey =
  | "tiktok"
  | "youtube"
  | "instagramOfficial"
  | "instagramLimited"
  | "threads"
  | "facebookManual"
  | "xBestEffort"
  | "suggested"
  | "paused"
  | "archived"
  | "neverListed"
  | "listFailed";

export function mockResearchPage(
  overrides: Partial<ResearchPage> &
    Pick<ResearchPage, "id" | "workspaceId" | "platform" | "handle">,
  now = Date.now(),
): ResearchPage {
  return {
    profileUrl: researchProfileUrl(overrides.platform, overrides.handle),
    displayName: overrides.handle,
    avatarUrl: null,
    source: "manual",
    addedBy: { id: "00000000-0000-4000-8000-0000000000a1", name: "Nadia Perera" },
    bio: null,
    link: null,
    category: null,
    verified: false,
    followers: 120_000,
    following: 210,
    postsCount: 340,
    status: "active",
    refreshCadence: "weekly",
    extractPolicy: "breakouts",
    nextRefreshAt: minutesAgo(-3 * 24 * 60, now),
    lastListedAt: daysAgo(4, now),
    listSource: "agent",
    lastListedDevice: MOCK_MAC_MINI,
    listLimits: [],
    listError: null,
    postsPerWeek: 4,
    medianViews: 24_000,
    medianLikes: 1_900,
    engagementRate: 0.064,
    breakoutRate: 0.13,
    breakouts90d: 3,
    lastBreakoutAt: daysAgo(20, now),
    followersTrend: [110_000, 112_500, 114_000, 116_200, 118_000, 120_000],
    relevance: 0.62,
    relevanceParts: { topics: null, keywords: 0.6, formats: 0.7, judged: null, reason: null },
    relevancePinned: false,
    postCount: 96,
    activeScan: null,
    createdAt: daysAgo(40, now),
    updatedAt: daysAgo(4, now),
    ...overrides,
  };
}

function mockPages(workspaceId: string, now: number): Record<MockPageKey, ResearchPage> {
  const page = (
    n: number,
    platform: ResearchPlatform,
    handle: string,
    overrides: Partial<ResearchPage> = {},
  ) => mockResearchPage({ id: pageId(n), workspaceId, platform, handle, ...overrides }, now);
  return {
    tiktok: page(1, "tiktok", "mildly.elsewhere", {
      displayName: "mildly elsewhere",
      bio: "How a hole becomes a… new one every Tuesday.",
      followers: 412_000,
      medianViews: 17_000,
      relevance: 0.91,
      relevanceParts: { topics: null, keywords: 0.88, formats: 0.95, judged: null, reason: null },
      breakoutRate: 0.23,
      breakouts90d: 7,
      lastBreakoutAt: daysAgo(2, now),
      postsPerWeek: 2.5,
      activeScan: {
        id: RESEARCH_MOCK_IDS.scanActive,
        kind: "scan",
        status: "extracting",
        counts: { listed: 120, picked: 8, extracted: 5, failed: 0 },
        createdAt: minutesAgo(14, now),
      },
    }),
    youtube: page(2, "youtube", "animagraffs", {
      displayName: "Animagraffs",
      followers: 2_400_000,
      medianViews: 310_000,
      relevance: 0.84,
      postsPerWeek: 0.5,
      listLimits: ["Dates are approximate"],
    }),
    instagramOfficial: page(3, "instagram", "interestingengineering", {
      displayName: "Interesting Engineering",
      verified: true,
      followers: 5_100_000,
      medianViews: 95_000,
      relevance: 0.55,
      listSource: "official_api",
      lastListedDevice: null,
      postsPerWeek: 21,
    }),
    instagramLimited: page(4, "instagram", "machine.minds", {
      followers: 38_000,
      medianViews: 9_000,
      relevance: 0.71,
      listLimits: ["12 newest posts and 12 newest reels, no dates"],
      postsPerWeek: null,
      breakoutRate: null,
      lastBreakoutAt: null,
    }),
    threads: page(5, "threads", "engineering.daily", {
      followers: 8_200,
      medianViews: null,
      medianLikes: 140,
      listLimits: ["About 10 newest posts"],
      relevance: 0.33,
      breakouts90d: 0,
      lastBreakoutAt: null,
    }),
    facebookManual: page(6, "facebook", "realengineering", {
      followers: null,
      following: null,
      postsCount: null,
      listSource: "manual",
      lastListedDevice: null,
      relevance: null,
      relevanceParts: { topics: null, keywords: null, formats: null, judged: null, reason: null },
      postsPerWeek: null,
      medianViews: 54_000,
      breakoutRate: null,
      followersTrend: [],
    }),
    xBestEffort: page(7, "x", "wonderofscience", {
      followers: 1_300_000,
      medianViews: null,
      medianLikes: 2_300,
      listLimits: ["About 20 newest posts, no views (best effort)"],
      relevance: 0.48,
    }),
    suggested: page(8, "tiktok", "bigmachines", {
      status: "suggested",
      lastListedAt: null,
      listSource: null,
      lastListedDevice: null,
      nextRefreshAt: null,
      followers: null,
      postCount: 0,
      followersTrend: [],
      relevance: 0.68,
      relevanceParts: {
        topics: null,
        keywords: null,
        formats: null,
        judged: 0.68,
        reason: "Studio analysed one of its posts.",
      },
    }),
    paused: page(9, "youtube", "smartereveryday", {
      status: "paused",
      refreshCadence: "weekly",
      nextRefreshAt: null,
      relevance: 0.4,
      relevancePinned: true,
      relevanceParts: { topics: null, keywords: 0.3, formats: 0.5, judged: 0.4, reason: null },
    }),
    archived: page(10, "tiktok", "oldrival", {
      status: "archived",
      nextRefreshAt: null,
      lastListedAt: daysAgo(120, now),
    }),
    neverListed: page(11, "tiktok", "newcomer.mech", {
      lastListedAt: null,
      listSource: null,
      lastListedDevice: null,
      nextRefreshAt: minutesAgo(-2, now),
      followers: null,
      following: null,
      postsCount: null,
      postsPerWeek: null,
      medianViews: null,
      medianLikes: null,
      engagementRate: null,
      breakoutRate: null,
      breakouts90d: 0,
      lastBreakoutAt: null,
      followersTrend: [],
      relevance: null,
      relevanceParts: { topics: null, keywords: null, formats: null, judged: null, reason: null },
      postCount: 0,
      createdAt: minutesAgo(1, now),
    }),
    listFailed: page(12, "x", "gearheads", {
      listError: {
        code: "rate_limited",
        message: "X answered 429 three times.",
        retryable: true,
      },
      lastListedAt: daysAgo(9, now),
    }),
  };
}

export function toPageRef(page: ResearchPage): ResearchPageRef {
  return {
    id: page.id,
    platform: page.platform,
    handle: page.handle,
    displayName: page.displayName,
    avatarUrl: page.avatarUrl,
    profileUrl: page.profileUrl,
    followers: page.followers,
    medianViews: page.medianViews,
    status: page.status,
    listLimits: page.listLimits,
  };
}

// ---------------------------------------------------------------------------------------------
// Posts

/** Which post shows which state of 5e. */
export type MockPostKey =
  | "listedOnly"
  | "queued"
  | "extracting"
  | "done"
  | "doneWithWarnings"
  | "failedLogin"
  | "failedNetwork"
  | "unavailable"
  | "image"
  | "carouselNoCover";

export function mockResearchPost(
  overrides: Partial<ResearchPost> & Pick<ResearchPost, "id" | "accountId" | "handle" | "platform">,
  now = Date.now(),
): ResearchPost {
  const externalId = overrides.externalId ?? `73000000000000${overrides.id.slice(-5)}`;
  return {
    externalId,
    url: `https://www.tiktok.com/@${overrides.handle}/video/${externalId}`,
    caption: "How a hole becomes a tunnel",
    postedAt: daysAgo(9, now),
    durationS: 71,
    views: 120_000,
    likes: 9_100,
    comments: 210,
    shares: 800,
    outlierScore: 7.1,
    topic: null,
    tags: [],
    hook: null,
    format: null,
    notes: null,
    source: "agent",
    firstSeenAt: daysAgo(9, now),
    updatedAt: daysAgo(1, now),
    kind: "video",
    width: 1080,
    height: 1920,
    saves: 1_300,
    isRepost: false,
    postedAtApprox: false,
    availability: "ok",
    checkedAt: daysAgo(1, now),
    extractStatus: "none",
    extractError: null,
    coverUrl: null,
    thumbnailUrl: overrides.coverUrl ?? null,
    thumbnailStatus: overrides.coverUrl ? "stored" : "pending",
    metricsAt: minutesAgo(25, now),
    hasIntel: false,
    ...overrides,
  };
}

/** A tiny vertical cover (an inline SVG), so tests and the dev app need no object store. */
export const MOCK_COVER_URL =
  "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='568'%3E%3Crect width='320' height='568' fill='%231a1c20'/%3E%3C/svg%3E";
export const MOCK_SPRITE_URL =
  "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1920' height='1136'%3E%3Crect width='1920' height='1136' fill='%23c8a26b'/%3E%3C/svg%3E";

function mockPosts(page: ResearchPage, now: number): Record<MockPostKey, ResearchPost> {
  const post = (n: number, overrides: Partial<ResearchPost> = {}) =>
    mockResearchPost(
      {
        id: postId(n),
        accountId: page.id,
        handle: page.handle,
        platform: page.platform,
        ...overrides,
      },
      now,
    );
  const error = (code: StudioErrorKind, message: string, retryable = false): JobError => ({
    code,
    message,
    retryable,
  });
  return {
    listedOnly: post(1, { outlierScore: 1.2, views: 20_000 }),
    queued: post(2, { extractStatus: "queued", outlierScore: 4.4, views: 75_000 }),
    extracting: post(3, { extractStatus: "running", outlierScore: 5.2, views: 88_000 }),
    done: post(4, {
      extractStatus: "done",
      hasIntel: true,
      coverUrl: MOCK_COVER_URL,
      outlierScore: 47.1,
      views: 801_000,
      likes: 61_000,
      hook: "If you dig a hole sideways",
    }),
    doneWithWarnings: post(5, {
      extractStatus: "done",
      hasIntel: true,
      coverUrl: MOCK_COVER_URL,
      outlierScore: 9.3,
    }),
    failedLogin: post(6, {
      extractStatus: "failed",
      extractError: error("login_required", "TikTok shows a login wall for this post."),
      outlierScore: 6,
    }),
    failedNetwork: post(7, {
      extractStatus: "failed",
      extractError: error("network", "The connection was reset while downloading.", true),
      outlierScore: 3.1,
    }),
    unavailable: post(8, {
      availability: "private_or_removed",
      checkedAt: daysAgo(2, now),
      extractStatus: "done",
      hasIntel: true,
      coverUrl: MOCK_COVER_URL,
      outlierScore: 12.4,
    }),
    image: post(9, {
      kind: "image",
      durationS: null,
      extractStatus: "skipped",
      outlierScore: 0.8,
    }),
    carouselNoCover: post(10, {
      kind: "carousel",
      durationS: null,
      extractStatus: "skipped",
      coverUrl: null,
      postedAt: null,
      postedAtApprox: false,
      outlierScore: null,
      views: null,
    }),
  };
}

const HASH = "8f3a1c0e5b7d2946";

function mockShots(): PostIntelShot[] {
  const roles = ["hook", "context", "info", "turn", "payoff", "cta"] as const;
  return roles.map((role, idx) => ({
    idx,
    startS: idx * 12,
    endS: idx === roles.length - 1 ? 71 : idx * 12 + 12,
    madeWith: idx % 2 === 0 ? "3d_render" : "screen_recording",
    route: idx % 2 === 0 ? "blender" : "remotion",
    role,
    shows: `Shot ${idx + 1}: a tunnel boring machine from the side`,
    camera: "slow push in",
    transition: idx === 0 ? null : "cut",
    onScreenText: idx === 0 ? "HOW A HOLE BECOMES A TUNNEL" : null,
    confidence: 0.8,
  }));
}

function mockFrames(): PostIntelFrame[] {
  return Array.from({ length: 8 }, (_, idx) => ({
    idx,
    shotIdx: idx === 0 ? 0 : idx === 7 ? null : Math.min(idx - 1, 5),
    tS: idx === 0 ? 0.5 : idx === 7 ? 70 : idx * 9,
    role: idx === 0 ? "hook" : idx === 7 ? "end" : "shot",
    phash: HASH,
    dhash: "0f0e0d0c0b0a0908",
    palette: [
      { hex: "#1a1c20", share: 0.6 },
      { hex: "#c8a26b", share: 0.3 },
      { hex: "#f2efe9", share: 0.1 },
    ],
    textDensity: idx === 0 ? 0.18 : 0.04,
    layout: [0, 0, 0, 0.1, 0.3, 0.1, 0, 0.2, 0],
    textSource: "ocr",
  }));
}

/** A full-depth intel without shots and frames, as the post page reads it. */
export function mockStoredIntel(now = Date.now()): StoredPostIntel {
  return {
    intelVersion: 1,
    depth: "full",
    reviewed: true,
    source: {
      platform: "tiktok",
      url: "https://www.tiktok.com/@mildly.elsewhere/video/7300000000000000004",
      externalId: "7300000000000000004",
      handle: "mildly.elsewhere",
    },
    durationS: 71,
    aspect: "9:16",
    language: "en",
    transcript:
      "If you dig a hole sideways, you have a cave. But caves collapse. So you line it with rings.",
    lines: [
      { startS: 0, endS: 2.4, text: "If you dig a hole sideways, you have a cave." },
      { startS: 2.4, endS: 4.1, text: "But caves collapse." },
      { startS: 4.1, endS: 6.3, text: "So you line it with rings." },
    ],
    hook: {
      words: "If you dig a hole sideways, you have a cave.",
      endS: 2.4,
      visual: "A shovel cutting into a hillside",
      onScreenText: "HOW A HOLE BECOMES A TUNNEL",
      type: "if-you",
      patternKey: null,
    },
    beats: [
      { label: "Setup", role: "hook", startS: 0, endS: 2.4, summary: "A hole, dug sideways." },
      { label: "Problem", role: "turn", startS: 2.4, endS: 30, summary: "It collapses." },
      { label: "Fix", role: "info", startS: 30, endS: 60, summary: "Segment rings hold it." },
      { label: "Payoff", role: "payoff", startS: 60, endS: 71, summary: "You built a tunnel." },
    ],
    pacing: {
      shots: 6,
      avgShotS: 11.8,
      cutsPerMinute: 5.1,
      wordsPerMinute: 168,
      speechShare: 0.92,
    },
    textStyle: {
      density: 0.06,
      positions: ["top", "middle"],
      caps: true,
      weight: "bold",
      colors: ["#ffffff", "#c8a26b"],
      animated: true,
    },
    captions: { present: true, burnedIn: true, wordsPerLine: 3, position: "middle", style: "pop" },
    voice: { present: true, source: "human", gender: "male", language: "en" },
    music: { present: true, bpm: 92, key: "A minor", genre: "ambient", source: "licensed" },
    sfx: [
      { type: "whoosh", times: [2.4, 30.1, 60] },
      { type: "impact", times: [4.1] },
    ],
    madeWith: { "3d_render": 0.7, screen_recording: 0.3 },
    palette: [
      { hex: "#1a1c20", share: 0.48 },
      { hex: "#c8a26b", share: 0.24 },
      { hex: "#f2efe9", share: 0.14 },
      { hex: "#5b6b7a", share: 0.09 },
      { hex: "#9a3b2e", share: 0.05 },
    ],
    cta: { text: "Follow to build the next one", type: "follow", atS: 68 },
    summary: "A build ladder: each beat is a failure on the machine, then the fix.",
    takeaways: ["One problem per beat.", "End on 'Congratulations, you built a…'"],
    engagement: {
      views: 801_000,
      likes: 61_000,
      comments: 900,
      shares: 4_000,
      saves: 7_000,
      capturedAt: daysAgo(1, now),
      ageDays: 9,
    },
    hookPhash: HASH,
    styleVec: Array.from({ length: 48 }, (_, i) => Math.round(((i * 37) % 100) / 10) / 10),
    spriteLayout: { cols: 6, rows: 2, cellW: 320, cellH: 568 },
    cmVersion: "0.21.0",
    warnings: [],
    extractedAt: daysAgo(1, now),
    studioRunId: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Tasks and scans

export function mockResearchTask(
  overrides: Partial<ResearchTask> & Pick<ResearchTask, "id" | "workspaceId" | "pageId">,
  now = Date.now(),
): ResearchTask {
  return {
    scanId: null,
    kind: "extract",
    postId: null,
    label: "Extract a post",
    status: "queued",
    progress: null,
    error: null,
    attempt: 1,
    device: null,
    wait: null,
    warnings: [],
    createdAt: minutesAgo(6, now),
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

const ERROR_MESSAGES: Record<StudioErrorKind, string> = {
  login_required: "TikTok shows a login wall for this post.",
  private_or_removed: "The post is private or was removed.",
  geo_blocked: "The post is not available in this country.",
  rate_limited: "TikTok answered 429 three times.",
  network: "The connection was reset while downloading.",
  too_long: "The video is 22 minutes long; the limit is 15.",
  too_large: "The video is 740 MB; the limit is 500 MB.",
  unsupported_link: "This is not a link to one post.",
  engine_missing: "The breakdown engine is not set up (cm analyze setup).",
  item_busy: "Another run is using this post.",
  analysis_missing: "This Mac no longer has the analysis.",
  timeout: "Stopped after 20 min.",
  agent_lost: "The studio Mac stopped answering.",
  upload_failed: "The object store refused the sprite.",
  output_missing: "intel.json was not written.",
  cm_failed: "panic: runtime error: index out of range [3] with length 3",
};

export interface MockResearchTasks {
  /** One queued task per wait reason; `backoff` is attempt 2 or a task over the daily cap. */
  waiting: Record<StudioWaitReason, ResearchTask>;
  /** One failed task per error kind. */
  failed: Record<StudioErrorKind, ResearchTask>;
  listRunning: ResearchTask;
  extractRunning: ResearchTask;
  succeeded: ResearchTask;
  succeededWithWarning: ResearchTask;
  cancelled: ResearchTask;
}

function mockTasks(
  workspaceId: string,
  page: ResearchPage,
  posts: Record<MockPostKey, ResearchPost>,
  now: number,
): MockResearchTasks {
  const base = { workspaceId, pageId: page.id };
  const waiting = Object.fromEntries(
    STUDIO_WAIT_REASONS.map((reason, index) => [
      reason,
      mockResearchTask(
        {
          ...base,
          id: taskId(0x100 + index),
          postId: posts.queued.id,
          label: `Extract ${posts.queued.externalId}`,
          wait: mockRunWait(reason, now),
          attempt: reason === "backoff" ? 2 : 1,
          error:
            reason === "backoff"
              ? { code: "rate_limited", message: ERROR_MESSAGES.rate_limited, retryable: true }
              : null,
        },
        now,
      ),
    ]),
  ) as Record<StudioWaitReason, ResearchTask>;
  const failed = Object.fromEntries(
    STUDIO_ERROR_KINDS.map((kind, index) => [
      kind,
      mockResearchTask(
        {
          ...base,
          id: taskId(0x200 + index),
          postId: posts.failedLogin.id,
          label: `Extract ${posts.failedLogin.externalId}`,
          status: "failed",
          device: MOCK_MAC_MINI,
          error: { code: kind, message: ERROR_MESSAGES[kind], retryable: false },
          startedAt: minutesAgo(30 + index, now),
          finishedAt: minutesAgo(28 + index, now),
        },
        now,
      ),
    ]),
  ) as Record<StudioErrorKind, ResearchTask>;
  return {
    waiting,
    failed,
    listRunning: mockResearchTask(
      {
        ...base,
        id: taskId(1),
        scanId: RESEARCH_MOCK_IDS.scanActive,
        kind: "list",
        label: `List @${page.handle}`,
        status: "running",
        device: MOCK_MAC_MINI,
        progress: { phase: "list", done: 80, total: 120 },
        startedAt: minutesAgo(2, now),
      },
      now,
    ),
    extractRunning: mockResearchTask(
      {
        ...base,
        id: taskId(2),
        scanId: RESEARCH_MOCK_IDS.scanActive,
        postId: posts.extracting.id,
        label: `Extract ${posts.extracting.externalId}`,
        status: "running",
        device: MOCK_MAC_MINI,
        progress: { phase: "signature", fraction: 0.62 },
        startedAt: minutesAgo(3, now),
      },
      now,
    ),
    succeeded: mockResearchTask(
      {
        ...base,
        id: taskId(3),
        scanId: RESEARCH_MOCK_IDS.scanActive,
        postId: posts.done.id,
        label: `Extract ${posts.done.externalId}`,
        status: "succeeded",
        device: MOCK_MAC_MINI,
        startedAt: minutesAgo(12, now),
        finishedAt: minutesAgo(11, now),
      },
      now,
    ),
    succeededWithWarning: mockResearchTask(
      {
        ...base,
        id: taskId(4),
        postId: posts.doneWithWarnings.id,
        label: `Extract ${posts.doneWithWarnings.externalId}`,
        status: "succeeded",
        device: MOCK_MAC_MINI,
        warnings: [
          { code: "sprite_skipped", message: "The workspace is over its frames budget." },
          { code: "ocr_failed", message: "On-screen text could not be read." },
        ],
        startedAt: minutesAgo(50, now),
        finishedAt: minutesAgo(48, now),
      },
      now,
    ),
    cancelled: mockResearchTask(
      {
        ...base,
        id: taskId(5),
        kind: "list",
        label: `List @${page.handle}`,
        status: "cancelled",
        finishedAt: minutesAgo(70, now),
      },
      now,
    ),
  };
}

function mockScans(workspaceId: string, page: ResearchPage, now: number) {
  const scan = (overrides: Partial<ResearchScan> & Pick<ResearchScan, "id">): ResearchScan => ({
    workspaceId,
    pageId: page.id,
    kind: "scan",
    status: "done",
    requested: { topN: 8, depth: "full" },
    counts: { listed: 120, picked: 8, extracted: 8, failed: 0 },
    reportEntryId: RESEARCH_MOCK_IDS.report,
    error: null,
    createdAt: daysAgo(7, now),
    finishedAt: daysAgo(7, now),
    ...overrides,
  });
  return {
    active: scan({
      id: RESEARCH_MOCK_IDS.scanActive,
      status: "extracting",
      counts: { listed: 120, picked: 8, extracted: 5, failed: 0 },
      reportEntryId: null,
      createdAt: minutesAgo(14, now),
      finishedAt: null,
    }),
    done: scan({ id: RESEARCH_MOCK_IDS.scanDone }),
    partial: scan({
      id: RESEARCH_MOCK_IDS.scanPartial,
      kind: "refresh",
      status: "partial",
      requested: { topN: 3, depth: "quick" },
      counts: { listed: 118, picked: 3, extracted: 2, failed: 1 },
      createdAt: daysAgo(14, now),
      finishedAt: daysAgo(14, now),
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// Page profile: detail, history, schedule

function mockPageDetail(page: ResearchPage): ResearchPageDetail {
  return {
    page,
    followersChange30d: page.followers === null ? null : 14_000,
    formats: [
      { key: "video", posts: 70, share: 0.73, medianOutlier: 1.4 },
      { key: "carousel", posts: 18, share: 0.19, medianOutlier: 0.7 },
      { key: "image", posts: 8, share: 0.08, medianOutlier: 0.4 },
    ],
    lengths: [
      { key: "under_15s", posts: 10, share: 0.1, medianOutlier: 0.6 },
      { key: "15_30s", posts: 22, share: 0.23, medianOutlier: 0.9 },
      { key: "30_60s", posts: 30, share: 0.31, medianOutlier: 1.2 },
      { key: "60_180s", posts: 30, share: 0.31, medianOutlier: 2.1 },
      { key: "over_180s", posts: 4, share: 0.05, medianOutlier: 0.5 },
    ],
    latestReportEntryId: RESEARCH_MOCK_IDS.report,
  };
}

function isoDay(days: number, now: number): string {
  return daysAgo(days, now).slice(0, 10);
}

function mockHistory(page: ResearchPage, now: number): ResearchPageHistory {
  const snapshots = Array.from({ length: 12 }, (_, i) => ({
    capturedOn: isoDay((11 - i) * 7, now),
    followers: 340_000 + i * 6_500,
    following: 80,
    postsCount: 190 + i * 2,
    medianViews: 15_000 + (i % 4) * 800,
    source: "agent",
  }));
  return {
    pageId: page.id,
    startsOn: snapshots[0]?.capturedOn ?? null,
    snapshots,
    weeks: snapshots.map((snapshot, i) => ({ weekStart: snapshot.capturedOn, posts: 2 + (i % 3) })),
  };
}

function emptyCells(): ResearchScheduleCell[][] {
  return Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ posts: 0, medianOutlier: null })),
  );
}

/** "Most posts: Tue and Thu 18:00 to 20:00. Best results: Sat 09:00." */
function mockSchedule(page: ResearchPage): ResearchPageSchedule {
  const busy: Record<string, ResearchScheduleCell> = {
    "1:18": { posts: 6, medianOutlier: 1.1 },
    "1:19": { posts: 6, medianOutlier: 1.1 },
    "3:18": { posts: 6, medianOutlier: 1.1 },
    "3:19": { posts: 6, medianOutlier: 1.1 },
    "5:9": { posts: 3, medianOutlier: 3.4 },
    "0:12": { posts: 1, medianOutlier: 0.8 },
  };
  const cells = emptyCells().map((row, day) =>
    row.map((cell, hour) => busy[`${day}:${hour}`] ?? cell),
  );
  return {
    pageId: page.id,
    timeZone: "Asia/Colombo",
    hasTimes: true,
    cells,
    postsPerWeek: page.postsPerWeek,
    typicalGapHours: 52,
    breakoutRate: page.breakoutRate,
  };
}

/** Instagram listed logged out: no posting times. */
function mockScheduleWithoutTimes(page: ResearchPage): ResearchPageSchedule {
  return {
    pageId: page.id,
    timeZone: "Asia/Colombo",
    hasTimes: false,
    cells: emptyCells(),
    postsPerWeek: null,
    typicalGapHours: null,
    breakoutRate: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Usage

export function mockResearchUsage(now = Date.now()): ResearchUsage {
  return {
    listingsToday: 12,
    extractionsToday: 38,
    framesBytes: Math.round(0.7 * GiB),
    pages: 12,
    limits: { ...RESEARCH_BUDGETS },
    resetsAt: minutesAgo(-6 * 60, now),
    metrics: { refreshMinutes: 60, windowDays: 30 },
    media: {
      thumbnailsStored: 41,
      thumbnailsPending: 6,
      thumbnailsMissing: 3,
      avatarsStored: 9,
      bytes: 2_400_000,
    },
  };
}

/** Both daily caps reached and the frames budget full: the over-budget banner. */
export function mockResearchUsageOverBudget(now = Date.now()): ResearchUsage {
  return {
    ...mockResearchUsage(now),
    listingsToday: RESEARCH_BUDGETS.listingsPerDay,
    extractionsToday: RESEARCH_BUDGETS.extractionsPerDay,
    framesBytes: RESEARCH_BUDGETS.framesBytes + 12 * MiB,
  };
}

// ---------------------------------------------------------------------------------------------
// The seed

export interface MockResearch {
  niche: WorkspaceNiche;
  emptyNiche: WorkspaceNiche;
  pages: Record<MockPageKey, ResearchPage>;
  /** The TikTok page's profile. */
  pageDetail: ResearchPageDetail;
  history: ResearchPageHistory;
  schedule: ResearchPageSchedule;
  scheduleWithoutTimes: ResearchPageSchedule;
  /** The TikTok page's posts, one per state. */
  posts: Record<MockPostKey, ResearchPost>;
  /** The done post's page; `postDetailListedOnly` before any extraction. */
  postDetail: ResearchPostDetail;
  postDetailWithoutSprite: ResearchPostDetail;
  postDetailListedOnly: ResearchPostDetail;
  tasks: MockResearchTasks;
  scans: ReturnType<typeof mockScans>;
  usage: ResearchUsage;
  usageOverBudget: ResearchUsage;
  landscape: ResearchLandscape;
  /** The activity feed, newest first. */
  events: ResearchEvent[];
  /** A project's Research card with nothing, and with the post it started from. */
  projectResearchEmpty: StudioProjectResearch;
  projectResearch: StudioProjectResearch;
}

export function researchSeed(workspaceId: string, now = Date.now()): MockResearch {
  const pages = mockPages(workspaceId, now);
  const page = pages.tiktok;
  const posts = mockPosts(page, now);
  const tasks = mockTasks(workspaceId, page, posts, now);
  const snapshots = Array.from({ length: 6 }, (_, i) => ({
    capturedAt: daysAgo(9 - i, now),
    views: 120_000 + i * 130_000,
    likes: 9_000 + i * 10_000,
    comments: 100 + i * 150,
    shares: 500 + i * 700,
  }));
  const postDetail: ResearchPostDetail = {
    post: posts.done,
    page: toPageRef(page),
    intel: mockStoredIntel(now),
    shots: mockShots(),
    frames: mockFrames(),
    sprite: { url: MOCK_SPRITE_URL, cols: 6, rows: 2, cellW: 320, cellH: 568 },
    snapshots,
    task: tasks.succeeded,
  };
  const active = Object.values(pages).filter((p) => p.status === "active" || p.status === "paused");
  return {
    niche: mockNiche(workspaceId, now),
    emptyNiche: mockEmptyNiche(workspaceId),
    pages,
    pageDetail: mockPageDetail(page),
    history: mockHistory(page, now),
    schedule: mockSchedule(page),
    scheduleWithoutTimes: mockScheduleWithoutTimes(pages.instagramLimited),
    posts,
    postDetail,
    postDetailWithoutSprite: {
      ...postDetail,
      post: posts.doneWithWarnings,
      sprite: null,
      task: tasks.succeededWithWarning,
      intel: {
        ...mockStoredIntel(now),
        warnings: [{ code: "sprite_skipped", message: "Over the frames budget." }],
      },
    },
    postDetailListedOnly: {
      post: posts.listedOnly,
      page: toPageRef(page),
      intel: null,
      shots: [],
      frames: [],
      sprite: null,
      snapshots: snapshots.slice(0, 2),
      task: null,
    },
    tasks,
    scans: mockScans(workspaceId, page, now),
    usage: mockResearchUsage(now),
    usageOverBudget: mockResearchUsageOverBudget(now),
    landscape: {
      niche: mockNiche(workspaceId, now),
      points: active.map((p) => ({
        page: toPageRef(p),
        relevance: p.relevance,
        medianViews: p.medianViews,
        followers: p.followers,
        breakoutRate: p.breakoutRate,
        postsPerWeek: p.postsPerWeek,
        lastBreakoutAt: p.lastBreakoutAt,
      })),
      studyFirst: [pages.tiktok, pages.youtube, pages.instagramLimited].map((p, i) => ({
        page: toPageRef(p),
        score: 4.2 - i * 0.6,
        lastBreakout: i === 0 ? posts.done : null,
      })),
      thisWeek: [
        {
          kind: "breakout",
          page: toPageRef(page),
          post: posts.done,
          before: null,
          after: null,
          at: daysAgo(2, now),
        },
        {
          kind: "followers",
          page: toPageRef(pages.youtube),
          post: null,
          before: 2_310_000,
          after: 2_400_000,
          at: daysAgo(3, now),
        },
        {
          kind: "cadence",
          page: toPageRef(pages.instagramOfficial),
          post: null,
          before: 14,
          after: 21,
          at: daysAgo(4, now),
        },
      ],
    },
    events: mockResearchEvents(workspaceId, pages, posts, now),
    projectResearchEmpty: { inspiredBy: [], related: [] },
    projectResearch: {
      inspiredBy: [posts.done],
      related: [posts.doneWithWarnings, posts.unavailable],
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Activity feed

/** A few days of the activity feed, one event of each kind, newest first. */
export function mockResearchEvents(
  workspaceId: string,
  pages: Record<MockPageKey, ResearchPage>,
  posts: Record<MockPostKey, ResearchPost>,
  now = Date.now(),
): ResearchEvent[] {
  const ref = (page: ResearchPage) => ({
    id: page.id,
    platform: page.platform,
    handle: page.handle,
    displayName: page.displayName,
    avatarUrl: page.avatarUrl,
  });
  const words = (page: ResearchPage) => ({ handle: page.handle, platform: page.platform });
  const postRef = (post: ResearchPost) => ({
    id: post.id,
    url: post.url,
    caption: post.caption,
    thumbnailUrl: post.thumbnailUrl,
    outlierScore: post.outlierScore,
    views: post.views,
  });
  const owner = { id: RESEARCH_MOCK_IDS.owner, name: "Nadia Perera" };
  const tiktok = pages.tiktok;
  let n = 0;
  const event = (
    minutes: number,
    kind: string,
    data: Record<string, unknown>,
    extra: Partial<ResearchEvent> = {},
  ): ResearchEvent => ({
    id: eventId(++n),
    workspaceId,
    kind,
    at: minutesAgo(minutes, now),
    page: null,
    post: null,
    device: null,
    actor: null,
    taskId: null,
    data,
    ...extra,
  });
  return [
    event(
      12,
      "listing_done",
      {
        ...words(tiktok),
        listedBy: "agent",
        purpose: "refresh",
        created: 3,
        updated: 27,
        breakouts: 1,
      },
      { page: ref(tiktok), device: MOCK_MAC_MINI },
    ),
    event(
      12,
      "breakout_detected",
      {
        ...words(tiktok),
        outlierScore: posts.done.outlierScore ?? 6,
        views: posts.done.views,
        caption: posts.done.caption,
      },
      { page: ref(tiktok), post: postRef(posts.done) },
    ),
    event(40, "thumbnails_backfilled", { stored: 54, failed: 2, avatars: 3, remaining: 11 }),
    event(70, "ideas_generated", {
      ideas: 3,
      day: new Date(now).toISOString().slice(0, 10),
      runId: hexId("f6475869-7a8b-4c9d-8eef-", 1),
      trigger: "schedule",
      method: "model",
      refining: false,
      top: { title: "How a car engine works", score: 86.4, type: "proven" },
    }),
    event(
      95,
      "listing_failed",
      {
        ...words(pages.instagramLimited),
        listedBy: "agent",
        reason: { code: "login_required", message: "Instagram asked the studio Mac to sign in." },
      },
      { page: ref(pages.instagramLimited), device: MOCK_MAC_MINI },
    ),
    event(
      130,
      "extraction_done",
      { ...words(tiktok), caption: posts.done.caption },
      { page: ref(tiktok), post: postRef(posts.done), device: MOCK_MAC_MINI },
    ),
    event(160, "extraction_queued", { posts: 3, depth: "full" }, { actor: owner }),
    event(
      26 * 60,
      "listing_done",
      {
        ...words(pages.instagramOfficial),
        listedBy: "official_api",
        purpose: "metrics",
        created: 1,
        updated: 18,
        breakouts: 0,
      },
      { page: ref(pages.instagramOfficial) },
    ),
    event(27 * 60, "budget_hit", {
      budget: "listings",
      cap: 40,
      resetsAt: minutesAgo(24 * 60 - 60, now),
    }),
    event(
      28 * 60,
      "page_cadence_changed",
      { ...words(pages.youtube), from: "weekly", to: "daily" },
      { page: ref(pages.youtube), actor: owner },
    ),
    event(3 * 24 * 60, "page_paused", words(pages.paused), {
      page: ref(pages.paused),
      actor: owner,
    }),
    event(
      3 * 24 * 60 + 30,
      "page_added",
      { ...words(pages.youtube), source: "manual" },
      { page: ref(pages.youtube), actor: owner },
    ),
    event(
      4 * 24 * 60,
      "page_removed",
      { handle: "old.channel", platform: "youtube", posts: 42 },
      {
        page: {
          id: null,
          platform: "youtube",
          handle: "old.channel",
          displayName: null,
          avatarUrl: null,
        },
        actor: owner,
      },
    ),
  ];
}
