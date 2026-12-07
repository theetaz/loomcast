import { rmSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate";
import {
  assets,
  competitorScans,
  competitorScanVideos,
  competitors,
  kbReferences,
  researchAccounts,
  researchPostIntel,
  researchVideos,
} from "../src/schema";
import { createTestDb, type TestDb } from "../src/testing";
import { insertJob, insertKbEntry, insertUser, insertWorkspace, randomHash } from "./fixtures";
import { migrateFolder, migrationsUpTo } from "./upgrade";

/** The last migration of the release before Research (phase 2 of Studio). */
const PREVIOUS_RELEASE = "0027_share_asset_storage_keys";

async function enumValues(testDb: TestDb, type: string): Promise<string[]> {
  const result = await testDb.db.execute<{ label: string }>(
    sql`select enumlabel as label from pg_enum join pg_type on pg_type.oid = pg_enum.enumtypid
        where typname = ${type} order by enumsortorder`,
  );
  return result.rows.map((row) => row.label);
}

const ANALYSIS = {
  hook: { text: "If you dig a hole sideways", type: "if-you", timeToHookMs: 2400 },
  structure: [
    { label: "Setup", startMs: 0, endMs: 2400, summary: "A hole, sideways." },
    { label: "Fix", startMs: 2400, summary: "Rings hold it." },
  ],
  pacing: { wordsPerMinute: 150, cutsPerMinute: 4, notes: "" },
  retention: [],
  cta: "Follow for part 2",
  takeaways: ["One problem per beat."],
  applicability: "Any machine.",
};

describe("the research migrations on a database of the previous release", () => {
  let testDb: TestDb;
  let folder: string;
  const seeded = {} as {
    userId: string;
    workspaceId: string;
    nasa: string;
    acme: string;
    gone: string;
    acmeAccount: string;
    randomAccount: string;
    acmeVideo: string;
  };

  beforeAll(async () => {
    testDb = await createTestDb({ empty: true });
    folder = migrationsUpTo(PREVIOUS_RELEASE);
    await migrateFolder(testDb.url, folder);
    const db = testDb.db;
    const user = await insertUser(db);
    const workspace = await insertWorkspace(db, user.id);
    seeded.userId = user.id;
    seeded.workspaceId = workspace.id;

    const competitor = async (
      platform: "instagram" | "threads",
      handle: string,
      deleted = false,
    ) => {
      const [row] = await db
        .insert(competitors)
        .values({
          workspaceId: workspace.id,
          platform,
          handle,
          profileUrl: `https://${platform}.com/${handle}`,
          displayName: handle.toUpperCase(),
          followersCount: 1_000,
          mediaCount: 40,
          notes: "From the old page",
          deletedAt: deleted ? new Date() : null,
        })
        .returning();
      if (row === undefined) throw new Error("no competitor");
      return row.id;
    };
    seeded.nasa = await competitor("instagram", "NASA");
    seeded.acme = await competitor("threads", "acme");
    seeded.gone = await competitor("instagram", "gone", true);

    // Accounts and a video stored by the previous release, written as it wrote them.
    const account = async (platform: string, handle: string, source: string) => {
      const result = await db.execute<{ id: string }>(
        sql`insert into research_accounts (workspace_id, platform, handle, source)
            values (${workspace.id}, ${platform}, ${handle}, ${source}) returning id`,
      );
      return result.rows[0]?.id ?? "";
    };
    seeded.acmeAccount = await account("threads", "acme", "discovered");
    seeded.randomAccount = await account("tiktok", "random", "discovered");
    const video = await db.execute<{ id: string }>(
      sql`insert into research_videos (workspace_id, account_id, platform, external_id, url, source, views)
          values (${workspace.id}, ${seeded.acmeAccount}, 'threads', 'Cx1', 'https://www.threads.net/@acme/post/Cx1', 'agent', 50)
          returning id`,
    );
    seeded.acmeVideo = video.rows[0]?.id ?? "";

    const scan = async (competitorId: string, source: "official_api" | "links") => {
      const [row] = await db
        .insert(competitorScans)
        .values({ competitorId, workspaceId: workspace.id, status: "done", source, topN: 3 })
        .returning();
      if (row === undefined) throw new Error("no scan");
      return row.id;
    };
    const reference = async (url: string, status: "done" | "failed") => {
      const entry = await insertKbEntry(db, {
        workspaceId: workspace.id,
        kind: "reference",
        title: url,
        bodyMd: "A build ladder of a tunnel.",
      });
      await db.insert(kbReferences).values({
        entryId: entry.id,
        url,
        platform: "instagram",
        analysis: status === "done" ? ANALYSIS : null,
        analysisStatus: status,
        mediaFacts: { durationMs: 71_000, cutsPerMinute: 5, wordsPerMinute: null, framesSeen: 6 },
      });
      return entry.id;
    };
    const nasaScan = await scan(seeded.nasa, "official_api");
    const acmeScan = await scan(seeded.acme, "links");
    const reelUrl = "https://www.instagram.com/reel/DAbc123/";
    const posted = new Date("2026-10-01T00:00:00Z");
    await db.insert(competitorScanVideos).values([
      {
        scanId: nasaScan,
        entryId: await reference(reelUrl, "done"),
        rank: 1,
        externalId: "17900000000000001",
        url: reelUrl,
        caption: "Tunnels",
        views: 900_000,
        likes: 40_000,
        comments: 300,
        postedAt: posted,
      },
      {
        scanId: nasaScan,
        entryId: await reference("https://www.instagram.com/reel/DFail/", "failed"),
        rank: 2,
        url: "https://www.instagram.com/reel/DFail/",
      },
      {
        scanId: acmeScan,
        entryId: await reference("https://www.threads.net/@acme/post/Cx1", "done"),
        rank: 1,
        url: "https://www.threads.net/@acme/post/Cx1",
        views: 60,
      },
    ]);

    await migrate(testDb.url);
    await migrate(testDb.url);
  });

  afterAll(async () => {
    await testDb.drop();
    rmSync(folder, { recursive: true, force: true });
  });

  it("add the research job type and the frame asset kind, usable once committed", async () => {
    const db = testDb.db;
    expect(await enumValues(testDb, "job_type")).toEqual(
      expect.arrayContaining(["tool.run", "studio.run_skill", "research.run"]),
    );
    // 0033 adds `research_media` after it.
    expect(await enumValues(testDb, "asset_kind")).toEqual(
      expect.arrayContaining(["research_frame", "research_media"]),
    );
    await insertJob(db, {
      workspaceId: seeded.workspaceId,
      createdBy: seeded.userId,
      type: "research.run",
    });
    await db.insert(assets).values({
      workspaceId: seeded.workspaceId,
      kind: "research_frame",
      status: "pending",
      bucket: "loomcast",
      storageKey: `projects/${seeded.workspaceId}/media/research_frame/${randomHash()}.webp`,
      filename: "cover.webp",
      mime: "image/webp",
      bytes: 18_000,
      sha256: randomHash(),
    });
  });

  it("turn every live competitor into a research page, once", async () => {
    const pages = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.workspaceId, seeded.workspaceId));
    expect(pages.map((page) => `${page.platform}:${page.handle}`).sort()).toEqual([
      "instagram:nasa",
      "threads:acme",
      "tiktok:random",
    ]);
    const nasa = pages.find((page) => page.handle === "nasa");
    expect(nasa).toMatchObject({
      competitorId: seeded.nasa,
      // 0033 names the source of pages that were competitors.
      source: "competitor",
      status: "active",
      refreshCadence: "weekly",
      extractPolicy: "breakouts",
      profileUrl: "https://www.instagram.com/nasa/",
      displayName: "NASA",
      followers: 1_000,
      postsCount: 40,
      listLimits: [],
      relevancePinned: false,
    });
    expect(nasa?.nextRefreshAt).toBeInstanceOf(Date);
    // An account that already named the competitor is linked to it, not duplicated.
    expect(pages.find((page) => page.handle === "acme")).toMatchObject({
      id: seeded.acmeAccount,
      competitorId: seeded.acme,
      source: "competitor",
      status: "active",
      profileUrl: "https://www.threads.net/@acme",
    });
    // An account that only had videos added waits as a suggestion.
    expect(pages.find((page) => page.handle === "random")).toMatchObject({
      status: "suggested",
      profileUrl: "https://www.tiktok.com/@random",
    });
  });

  it("store each analysed scan video as a post with quick intel", async () => {
    const db = testDb.db;
    const videos = await db
      .select()
      .from(researchVideos)
      .where(eq(researchVideos.workspaceId, seeded.workspaceId));
    expect(videos.map((video) => video.externalId).sort()).toEqual(["Cx1", "DAbc123"]);
    const reel = videos.find((video) => video.externalId === "DAbc123");
    expect(reel).toMatchObject({
      platform: "instagram",
      source: "business_discovery",
      views: 900_000,
      extractStatus: "done",
      availability: "ok",
      hook: "If you dig a hole sideways",
      // 0033 reads the kind from the link.
      kind: "reel",
    });
    expect(videos.find((video) => video.externalId === "Cx1")).toMatchObject({
      id: seeded.acmeVideo,
      views: 50,
      extractStatus: "done",
    });

    const [intel] = await db
      .select()
      .from(researchPostIntel)
      .where(eq(researchPostIntel.videoId, reel?.id ?? ""));
    expect(intel).toMatchObject({
      intelVersion: 1,
      depth: "quick",
      reviewed: false,
      durationS: 71,
      hook: {
        words: "If you dig a hole sideways",
        endS: 2.4,
        visual: null,
        onScreenText: null,
        type: "if-you",
        patternKey: null,
      },
      beats: [
        { label: "Setup", role: null, startS: 0, endS: 2.4, summary: "A hole, sideways." },
        { label: "Fix", role: null, startS: 2.4, endS: 2.4, summary: "Rings hold it." },
      ],
      pacing: {
        shots: 0,
        avgShotS: null,
        cutsPerMinute: 5,
        wordsPerMinute: 150,
        speechShare: null,
      },
      cta: { text: "Follow for part 2", type: null, atS: null },
      summary: "A build ladder of a tunnel.",
      takeaways: ["One problem per beat."],
      lines: [],
      sfx: [],
      madeWith: {},
      palette: [],
      cmVersion: "backfill",
      studioRunId: null,
    });
    expect(intel?.engagement).toMatchObject({ views: 900_000, likes: 40_000, comments: 300 });
    const count = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from research_post_intel where workspace_id = ${seeded.workspaceId}`,
    );
    expect(count.rows[0]?.n).toBe(2);
    // Both analyses open with the same hook, which the generated search column finds.
    const search = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from research_post_intel
          where search @@ plainto_tsquery('english', 'sideways')`,
    );
    expect(search.rows[0]?.n).toBe(2);
  });
});
