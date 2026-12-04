import type { PostIntelInput, ProfileListing } from "@loomcast/contracts";
import type { Database } from "@loomcast/db";
import { createEventBus, type EventBus } from "../src/lib/bus";
import { createLogger } from "../src/lib/logger";
import type { Storage } from "../src/lib/storage";
import { createUnconfiguredStorage } from "../src/lib/storage/unconfigured";
import { createAssetsService } from "../src/modules/assets/service";
import { createJobsService } from "../src/modules/jobs/service";
import { createKbService } from "../src/modules/kb/service";
import type { ResearchCoreDeps } from "../src/modules/research/context";
import { createResearchCore, type ResearchCore } from "../src/modules/research/core";
import type { StudioActor } from "../src/modules/studio/actor";
import {
  createTestClock,
  insertUser,
  insertWorkspace,
  type TestClock,
  testConfig,
} from "./support";

export const T0 = new Date("2026-12-04T12:00:00.000Z");

/** A seeded random source: the same jitter on every run. */
export function seededRandom(seed = 1): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

export interface ResearchHarness {
  db: Database;
  bus: EventBus;
  clock: TestClock;
  research: ResearchCore;
  deps: ResearchCoreDeps;
  userId: string;
  workspaceId: string;
  actor: StudioActor;
}

/** A research core over `db` with a fake clock, seeded jitter and offline devices. */
export async function researchHarness(
  db: Database,
  options: { storage?: Storage; overrides?: Partial<ResearchCoreDeps> } = {},
): Promise<ResearchHarness> {
  const logger = createLogger({ level: "silent" });
  const bus = createEventBus(logger);
  const clock = createTestClock(T0);
  const jobs = createJobsService({ db, bus, clock });
  const assets = createAssetsService({
    db,
    bus,
    clock,
    logger,
    storage: options.storage ?? createUnconfiguredStorage(),
    config: { assetVerifyMaxBytes: 1024 * 1024 },
  });
  const deps: ResearchCoreDeps = {
    db,
    bus,
    clock,
    logger,
    assets,
    jobs,
    kb: createKbService({ db, bus, jobs }),
    vault: undefined as never,
    platforms: testConfig().platforms,
    random: seededRandom(),
    ...options.overrides,
  };
  const user = await insertUser(db);
  const workspaceId = await insertWorkspace(db, { createdBy: user.id });
  return {
    db,
    bus,
    clock,
    deps,
    research: createResearchCore(deps),
    userId: user.id,
    workspaceId,
    actor: { kind: "user", userId: user.id },
  };
}

/** A TikTok listing of `count` posts, numbered from `from`. */
export function tiktokListing(
  count: number,
  overrides: {
    handle?: string;
    from?: number;
    views?: (n: number) => number | null;
    profile?: Partial<ProfileListing["profile"]>;
    postedAt?: (n: number) => string | null;
  } = {},
): ProfileListing {
  const handle = overrides.handle ?? "mildly.elsewhere";
  const from = overrides.from ?? 1;
  return {
    listingVersion: 1,
    profile: {
      platform: "tiktok",
      handle,
      externalId: "6800000000000000000",
      name: "mildly elsewhere",
      bio: "How a hole becomes a…",
      link: null,
      category: null,
      verified: false,
      followers: 412_000,
      following: 80,
      posts: 214,
      strategy: "native",
      limits: [],
      ...overrides.profile,
    },
    listed: Array.from({ length: count }, (_, i) => {
      const n = from + i;
      return {
        id: `73${String(n).padStart(17, "0")}`,
        url: `https://www.tiktok.com/@${handle}/video/73${String(n).padStart(17, "0")}`,
        kind: "video" as const,
        caption: `Post ${n}`,
        postedAt:
          overrides.postedAt?.(n) ?? new Date(T0.getTime() - n * 24 * 60 * 60_000).toISOString(),
        postedAtApprox: false,
        durationS: 60,
        width: 1080,
        height: 1920,
        views: overrides.views?.(n) ?? 10_000,
        likes: 1_000,
        comments: 10,
        shares: 5,
        saves: 3,
        isRepost: false,
      };
    }),
  };
}

/** A full-depth intel of `post` with three shots and three kept frames. */
export function intelFor(
  post: { platform: string; externalId: string; url: string | null },
  overrides: Partial<PostIntelInput> = {},
): PostIntelInput {
  const hash = "8f3a1c0e5b7d2946";
  return {
    intelVersion: 1,
    depth: "full",
    reviewed: false,
    source: {
      platform: post.platform as "tiktok",
      url: post.url ?? "",
      externalId: post.externalId,
      handle: null,
    },
    durationS: 71,
    aspect: "9:16",
    language: "en",
    transcript: "If you dig a hole sideways, you have a cave.",
    lines: [{ startS: 0, endS: 2.4, text: "If you dig a hole sideways, you have a cave." }],
    hook: {
      words: "If you dig a hole sideways",
      endS: 2.4,
      visual: "A shovel",
      onScreenText: null,
      type: "if-you",
      patternKey: null,
    },
    beats: [{ label: "Setup", role: "hook", startS: 0, endS: 2.4, summary: "A hole." }],
    pacing: { shots: 3, avgShotS: 23.7, cutsPerMinute: 2.5, wordsPerMinute: 160, speechShare: 0.9 },
    textStyle: null,
    captions: null,
    voice: { present: true, source: "human", gender: null, language: "en" },
    music: null,
    sfx: [],
    madeWith: { "3d_render": 1 },
    palette: [{ hex: "#1a1c20", share: 1 }],
    cta: null,
    summary: "A build ladder.",
    takeaways: ["One problem per beat."],
    engagement: null,
    hookPhash: hash,
    styleVec: Array.from({ length: 48 }, (_, i) => (i % 10) / 10),
    spriteLayout: { cols: 6, rows: 2, cellW: 320, cellH: 568 },
    cmVersion: "0.21.0",
    shots: [0, 1, 2].map((idx) => ({
      idx,
      startS: idx * 20,
      endS: idx * 20 + 20,
      madeWith: "3d_render",
      route: "blender",
      role: idx === 0 ? ("hook" as const) : ("info" as const),
      shows: "A machine",
      camera: null,
      transition: null,
      onScreenText: null,
      confidence: 0.8,
    })),
    frames: [
      { idx: 0, shotIdx: 0, tS: 0.5, role: "hook" as const },
      { idx: 1, shotIdx: 1, tS: 30, role: "shot" as const },
      { idx: 2, shotIdx: null, tS: 70, role: "end" as const },
    ].map((frame) => ({
      ...frame,
      phash: "ff00000000000001",
      dhash: "0f0e0d0c0b0a0908",
      palette: [{ hex: "#1a1c20", share: 0.7 }],
      textDensity: 0.1,
      layout: [0, 0, 0, 0, 0.2, 0, 0, 0.4, 1],
      textSource: "ocr" as const,
    })),
    warnings: [],
    ...overrides,
  };
}

/** The job token of a task's current job, as a studio agent calls with it. */
export function jobToken(userId: string, jobId: string | null): StudioActor {
  return { kind: "token", tokenId: "00000000-0000-4000-8000-0000000000aa", userId, jobId };
}
