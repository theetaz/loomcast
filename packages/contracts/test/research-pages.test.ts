import { describe, expect, it } from "vitest";
import {
  ASSET_KIND_MAX_BYTES,
  CreateResearchPagesRequestSchema,
  CreateResearchScanRequestSchema,
  ExtractResearchPostsRequestSchema,
  isAssetMimeTypeFor,
  PutWorkspaceNicheRequestSchema,
  parseResearchProfile,
  RESEARCH_BUDGETS,
  RESEARCH_FRAME_LIMITS,
  RESEARCH_PLATFORMS,
  ResearchPageScheduleSchema,
  ResearchPageSchema,
  type ResearchPlatform,
  ResearchPostSchema,
  ResearchPostsQuerySchema,
  ResearchTaskSchema,
  researchExternalIdFromUrl,
  researchProfileUrl,
  researchRelevance,
  researchTaskJobKey,
  routes,
  UpdateResearchPageRequestSchema,
  UpdateResearchSettingsRequestSchema,
} from "../src";
import { researchPage, researchPost, researchTask } from "./research-fixtures";

describe("parseResearchProfile", () => {
  const links: [ResearchPlatform, string][] = [
    ["instagram", "https://www.instagram.com/Nat.Geo/"],
    ["instagram", "instagram.com/nat.geo?igsh=abc"],
    ["tiktok", "https://www.tiktok.com/@nat.geo"],
    ["tiktok", "https://m.tiktok.com/@nat.geo/video/7300000000000000001"],
    ["youtube", "https://www.youtube.com/@nat.geo/shorts"],
    ["facebook", "https://www.facebook.com/nat.geo"],
    ["threads", "https://www.threads.net/@nat.geo"],
    ["threads", "https://threads.com/@nat.geo/post/abc"],
    ["x", "https://x.com/nat.geo"],
    ["x", "https://twitter.com/nat.geo/status/1"],
  ];

  it.each(links)("reads a %s link: %s", (platform, link) => {
    expect(parseResearchProfile(link)).toEqual({
      platform,
      handle: "nat.geo",
      profileUrl: researchProfileUrl(platform, "nat.geo"),
    });
    expect(parseResearchProfile(link, platform)?.handle).toBe("nat.geo");
  });

  it.each([...RESEARCH_PLATFORMS])("reads a %s handle with the platform picked", (platform) => {
    expect(parseResearchProfile("@Nat.Geo", platform)).toEqual({
      platform,
      handle: "nat.geo",
      profileUrl: researchProfileUrl(platform, "nat.geo"),
    });
    expect(parseResearchProfile("nat_geo", platform)?.handle).toBe("nat_geo");
  });

  it("refuses post links without a page, platform pages, other hosts and handles without a platform", () => {
    for (const input of [
      "@nat.geo",
      "https://www.instagram.com/reel/abc/",
      "https://www.tiktok.com/nat.geo",
      "https://www.youtube.com/watch?v=abc",
      "https://www.youtube.com/channel/UC123",
      "https://x.com/home",
      "https://instagram.com.example.net/nat.geo",
      "https://www.instagram.com/",
      "https://user:pw@x.com/nat.geo",
      "@bad handle",
      "@a/b",
      "--flag",
    ]) {
      expect(parseResearchProfile(input), input).toBe(null);
    }
    expect(parseResearchProfile("@bad handle", "tiktok")).toBe(null);
    expect(parseResearchProfile("https://x.com/nat.geo", "tiktok")).toBe(null);
  });

  it("builds the profile URL the agent hands to cm", () => {
    expect(RESEARCH_PLATFORMS.map((platform) => researchProfileUrl(platform, "H"))).toEqual([
      "https://www.instagram.com/h/",
      "https://www.tiktok.com/@h",
      "https://www.youtube.com/@h",
      "https://www.facebook.com/h",
      "https://www.threads.net/@h",
      "https://x.com/h",
    ]);
  });

  it("reads an X post's id", () => {
    expect(researchExternalIdFromUrl("x", "https://x.com/nat.geo/status/1790000000000000001")).toBe(
      "1790000000000000001",
    );
  });
});

describe("research requests", () => {
  it("adds up to 20 lines and points at the line that does not parse", () => {
    const ok = { pages: [{ input: "https://www.tiktok.com/@a" }, { input: "@b", platform: "x" }] };
    expect(CreateResearchPagesRequestSchema.safeParse(ok).success).toBe(true);
    const bad = CreateResearchPagesRequestSchema.safeParse({
      pages: [{ input: "https://www.tiktok.com/@a" }, { input: "@b" }],
    });
    expect(bad.error?.issues.map((issue) => issue.path.join("."))).toEqual(["pages.1.input"]);
    const many = { pages: Array.from({ length: 21 }, () => ({ input: "@a", platform: "x" })) };
    expect(CreateResearchPagesRequestSchema.safeParse(many).success).toBe(false);
  });

  it("updates a page but never back to suggested, and needs a field", () => {
    expect(UpdateResearchPageRequestSchema.safeParse({ status: "paused" }).success).toBe(true);
    expect(UpdateResearchPageRequestSchema.safeParse({ judged: null }).success).toBe(true);
    expect(UpdateResearchPageRequestSchema.safeParse({ status: "suggested" }).success).toBe(false);
    expect(UpdateResearchPageRequestSchema.safeParse({}).success).toBe(false);
  });

  it("defaults a scan to the top 8 at full depth", () => {
    expect(CreateResearchScanRequestSchema.parse({})).toEqual({ topN: 8, depth: "full" });
    expect(CreateResearchScanRequestSchema.safeParse({ topN: 21 }).success).toBe(false);
  });

  it("extracts at most 20 distinct posts", () => {
    const id = researchPost.id;
    expect(ExtractResearchPostsRequestSchema.parse({ videoIds: [id] })).toEqual({
      videoIds: [id],
      depth: "full",
    });
    expect(ExtractResearchPostsRequestSchema.safeParse({ videoIds: [id, id] }).success).toBe(false);
  });

  it("reads the posts filters from a query string", () => {
    expect(
      ResearchPostsQuerySchema.parse({ minOutlier: "3", extracted: "true", limit: "20" }),
    ).toEqual({ minOutlier: 3, extracted: true, limit: 20 });
    expect(ResearchPostsQuerySchema.parse({ length: "15_30s,30_60s" }).length).toEqual([
      "15_30s",
      "30_60s",
    ]);
    expect(ResearchPostsQuerySchema.parse({ length: ["under_15s", "over_180s"] }).length).toEqual([
      "under_15s",
      "over_180s",
    ]);
    expect(ResearchPostsQuerySchema.safeParse({ length: "15_30s,forever" }).success).toBe(false);
  });

  it("keeps the niche's lists short and distinct", () => {
    const niche = { statement: null, keywords: ["a"], topics: [], audience: null, exclusions: [] };
    expect(PutWorkspaceNicheRequestSchema.safeParse(niche).success).toBe(true);
    expect(
      PutWorkspaceNicheRequestSchema.safeParse({ ...niche, keywords: ["a", "A"] }).success,
    ).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => `k${i}`);
    expect(PutWorkspaceNicheRequestSchema.safeParse({ ...niche, topics: many }).success).toBe(
      false,
    );
  });

  it("caps the daily budgets", () => {
    expect(RESEARCH_BUDGETS).toEqual({
      listingsPerDay: 60,
      extractionsPerDay: 150,
      framesBytes: 2 * 1024 ** 3,
      pagesPerWorkspace: 100,
    });
    expect(UpdateResearchSettingsRequestSchema.safeParse({ listingsPerDay: 80 }).success).toBe(
      true,
    );
    expect(UpdateResearchSettingsRequestSchema.safeParse({ extractionsPerDay: 501 }).success).toBe(
      false,
    );
    expect(UpdateResearchSettingsRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe("research shapes", () => {
  it("parse the page, post and task fixtures", () => {
    expect(ResearchPageSchema.parse(researchPage)).toEqual(researchPage);
    expect(ResearchPostSchema.parse(researchPost)).toEqual(researchPost);
    expect(ResearchTaskSchema.parse(researchTask)).toEqual(researchTask);
  });

  it("weighs relevance and spreads missing parts", () => {
    const parts = { topics: 1, keywords: 0.5, formats: 0.5, judged: 0, reason: null };
    expect(researchRelevance(parts)).toBe(0.6);
    // Without topics, its weight goes to keywords: (0.6 × 0.5 + 0.2 × 0.5) / 0.8.
    expect(researchRelevance({ ...parts, topics: null, judged: null })).toBe(0.5);
    expect(
      researchRelevance({
        topics: null,
        keywords: null,
        formats: null,
        judged: null,
        reason: null,
      }),
    ).toBe(null);
  });

  it("holds a 7 × 24 schedule", () => {
    const cell = { posts: 0, medianOutlier: null };
    const schedule = {
      pageId: researchPage.id,
      timeZone: "Asia/Colombo",
      hasTimes: false,
      cells: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => cell)),
      postsPerWeek: null,
      typicalGapHours: null,
      breakoutRate: null,
    };
    expect(ResearchPageScheduleSchema.safeParse(schedule).success).toBe(true);
    expect(
      ResearchPageScheduleSchema.safeParse({ ...schedule, cells: schedule.cells.slice(1) }).success,
    ).toBe(false);
  });

  it("keys a task's jobs by attempt", () => {
    expect(researchTaskJobKey(researchTask.id)).toBe(`research.task:${researchTask.id}`);
    expect(researchTaskJobKey(researchTask.id, 3)).toBe(`research.task:${researchTask.id}:3`);
  });

  it("stores frames as small WebP research_frame assets", () => {
    expect(isAssetMimeTypeFor("research_frame", "image/webp")).toBe(true);
    expect(isAssetMimeTypeFor("research_frame", "image/png")).toBe(false);
    expect(ASSET_KIND_MAX_BYTES.research_frame).toBe(RESEARCH_FRAME_LIMITS.spriteBytes);
  });

  it("route the research block under session auth", () => {
    const names = Object.keys(routes).filter(
      (name) => name.startsWith("research.") || name.startsWith("niche."),
    );
    expect(names.sort()).toEqual(
      [
        "niche.get",
        "niche.put",
        "research.events.list",
        "research.frames.drop",
        "research.ideas.list",
        "research.ideas.run",
        "research.ideas.settings",
        "research.ideas.toProject",
        "research.ideas.update",
        "research.landscape",
        "research.pages.create",
        "research.pages.delete",
        "research.pages.get",
        "research.pages.history",
        "research.pages.list",
        "research.pages.refresh",
        "research.pages.scan",
        "research.pages.schedule",
        "research.pages.update",
        "research.posts.extract",
        "research.posts.get",
        "research.posts.list",
        "research.posts.page",
        "research.posts.toKnowledge",
        "research.posts.toProject",
        "research.scans.cancel",
        "research.scans.get",
        "research.settings",
        "research.tasks.cancel",
        "research.tasks.get",
        "research.tasks.list",
        "research.tasks.retryNow",
        "research.usage",
      ].sort(),
    );
    for (const name of names) {
      expect(routes[name as keyof typeof routes].auth).toBe("session");
    }
  });
});
