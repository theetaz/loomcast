import {
  RESEARCH_EXTRACT_STATUSES,
  RESEARCH_PAGE_STATUSES,
  RESEARCH_PLATFORMS,
  ResearchLandscapeSchema,
  ResearchPageDetailSchema,
  ResearchPageHistorySchema,
  ResearchPageScheduleSchema,
  ResearchPageSchema,
  ResearchPostDetailSchema,
  ResearchPostSchema,
  ResearchScanSchema,
  ResearchTaskSchema,
  ResearchUsageSchema,
  STUDIO_ERROR_KINDS,
  STUDIO_WAIT_REASONS,
  StudioProjectResearchSchema,
  WorkspaceNicheSchema,
} from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { researchSeed } from "@/mocks/research";

const WORKSPACE = "0b1c2d3e-4f50-4612-8a7b-9c0d1e2f3a4b";
const NOW = Date.parse("2026-12-04T12:00:00.000Z");

describe("research fixtures", () => {
  const seed = researchSeed(WORKSPACE, NOW);
  const tasks = [
    ...Object.values(seed.tasks.waiting),
    ...Object.values(seed.tasks.failed),
    seed.tasks.listRunning,
    seed.tasks.extractRunning,
    seed.tasks.succeeded,
    seed.tasks.succeededWithWarning,
    seed.tasks.cancelled,
  ];

  it("follow the contracts", () => {
    for (const niche of [seed.niche, seed.emptyNiche]) WorkspaceNicheSchema.parse(niche);
    for (const page of Object.values(seed.pages)) {
      expect(ResearchPageSchema.parse(page)).toEqual(page);
    }
    for (const post of Object.values(seed.posts)) {
      expect(ResearchPostSchema.parse(post)).toEqual(post);
    }
    for (const task of tasks) expect(ResearchTaskSchema.parse(task)).toEqual(task);
    for (const scan of Object.values(seed.scans)) ResearchScanSchema.parse(scan);
    for (const detail of [
      seed.postDetail,
      seed.postDetailWithoutSprite,
      seed.postDetailListedOnly,
    ]) {
      ResearchPostDetailSchema.parse(detail);
    }
    ResearchPageDetailSchema.parse(seed.pageDetail);
    ResearchPageHistorySchema.parse(seed.history);
    ResearchPageScheduleSchema.parse(seed.schedule);
    ResearchPageScheduleSchema.parse(seed.scheduleWithoutTimes);
    ResearchUsageSchema.parse(seed.usage);
    ResearchUsageSchema.parse(seed.usageOverBudget);
    ResearchLandscapeSchema.parse(seed.landscape);
    StudioProjectResearchSchema.parse(seed.projectResearch);
    StudioProjectResearchSchema.parse(seed.projectResearchEmpty);
  });

  it("cover every platform, page status, extract status, wait reason and error kind", () => {
    const pages = Object.values(seed.pages);
    expect(new Set(pages.map((page) => page.platform))).toEqual(new Set(RESEARCH_PLATFORMS));
    expect(new Set(pages.map((page) => page.status))).toEqual(new Set(RESEARCH_PAGE_STATUSES));
    expect(new Set(Object.values(seed.posts).map((post) => post.extractStatus))).toEqual(
      new Set(RESEARCH_EXTRACT_STATUSES),
    );
    expect(Object.keys(seed.tasks.waiting).sort()).toEqual([...STUDIO_WAIT_REASONS].sort());
    expect(Object.keys(seed.tasks.failed).sort()).toEqual([...STUDIO_ERROR_KINDS].sort());
    expect(new Set(tasks.map((task) => task.id)).size).toBe(tasks.length);
    expect(new Set(pages.map((page) => page.id)).size).toBe(pages.length);
  });

  it("keep the states the screens word", () => {
    expect(seed.pages.instagramLimited.listLimits).not.toEqual([]);
    expect(seed.pages.facebookManual.listSource).toBe("manual");
    expect(seed.pages.tiktok.activeScan?.status).toBe("extracting");
    expect(seed.scheduleWithoutTimes.hasTimes).toBe(false);
    expect(seed.postDetailWithoutSprite.sprite).toBeNull();
    expect(seed.posts.unavailable.availability).toBe("private_or_removed");
    expect(seed.posts.carouselNoCover.coverUrl).toBeNull();
    expect(seed.usageOverBudget.framesBytes).toBeGreaterThan(
      seed.usageOverBudget.limits.framesBytes,
    );
  });
});
