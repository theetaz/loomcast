import type { ProfileListing } from "@loomcast/contracts";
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
