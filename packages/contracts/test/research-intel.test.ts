import { describe, expect, it } from "vitest";
import {
  INTEL_LIMITS,
  LISTING_LIMITS,
  PostIntelSchema,
  ProfileListingSchema,
  ResearchPostDetailSchema,
  StoredPostIntelSchema,
} from "../src";
import { at } from "./fixtures";
import { postIntel, profileListing, researchPage, researchPost } from "./research-fixtures";

function issuePaths(result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) {
  return (result.error?.issues ?? []).map((issue) => issue.path.join("."));
}

describe("PostIntel v1", () => {
  it("round-trips a full intel", () => {
    const intel = postIntel();
    expect(PostIntelSchema.parse(intel)).toEqual(intel);
  });

  it("refuses every list past its bound", () => {
    const base = postIntel();
    const over = (key: string, value: unknown) =>
      PostIntelSchema.safeParse({ ...base, [key]: value });
    const line = { startS: 0, endS: 1, text: "a" };
    expect(over("lines", Array(INTEL_LIMITS.lines + 1).fill(line)).success).toBe(false);
    expect(over("beats", Array(INTEL_LIMITS.beats + 1).fill(base.beats[0])).success).toBe(false);
    expect(over("sfx", Array(INTEL_LIMITS.sfx + 1).fill(base.sfx[0])).success).toBe(false);
    expect(over("takeaways", Array(INTEL_LIMITS.takeaways + 1).fill("a")).success).toBe(false);
    expect(over("palette", Array(INTEL_LIMITS.palette + 1).fill(base.palette[0])).success).toBe(
      false,
    );
    expect(over("transcript", "a".repeat(INTEL_LIMITS.transcript + 1)).success).toBe(false);
    expect(over("summary", "a".repeat(INTEL_LIMITS.summary + 1)).success).toBe(false);
    expect(over("styleVec", Array(47).fill(0.5)).success).toBe(false);
    expect(over("styleVec", [...Array(47).fill(0.5), 1.5]).success).toBe(false);
  });

  it("checks hashes, shots, frames and shares", () => {
    const base = postIntel();
    expect(
      issuePaths(PostIntelSchema.safeParse({ ...base, hookPhash: "8F3A1C0E5B7D2946" })),
    ).toEqual(["hookPhash"]);
    expect(issuePaths(PostIntelSchema.safeParse({ ...base, intelVersion: 2 }))).toEqual([
      "intelVersion",
    ]);
    const shots = base.shots.map((shot, i) => (i === 1 ? { ...shot, idx: 5 } : shot));
    expect(issuePaths(PostIntelSchema.safeParse({ ...base, shots }))).toEqual(["shots.1.idx"]);
    const frames = [...base.frames, ...base.frames.slice(0, 1)];
    expect(issuePaths(PostIntelSchema.safeParse({ ...base, frames }))).toEqual(["frames.3.idx"]);
    expect(
      issuePaths(PostIntelSchema.safeParse({ ...base, madeWith: { a: 0.7, b: 0.6 } })),
    ).toEqual(["madeWith"]);
    expect(
      PostIntelSchema.safeParse({
        ...base,
        spriteLayout: { cols: 1, rows: 2, cellW: 320, cellH: 568 },
      }).success,
    ).toBe(false);
    const layout = base.frames.map((frame) => ({ ...frame, layout: [0, 0, 0] }));
    expect(PostIntelSchema.safeParse({ ...base, frames: layout }).success).toBe(false);
  });

  it("serves stored intel without shots and frames, beside them in the post page", () => {
    const { shots, frames, ...rest } = PostIntelSchema.parse(postIntel());
    const intel = { ...rest, extractedAt: at, studioRunId: null };
    expect(StoredPostIntelSchema.parse(intel)).toEqual(intel);
    const detail = {
      post: researchPost,
      page: {
        id: researchPage.id,
        platform: researchPage.platform,
        handle: researchPage.handle,
        displayName: researchPage.displayName,
        avatarUrl: researchPage.avatarUrl,
        profileUrl: researchPage.profileUrl,
        followers: researchPage.followers,
        medianViews: researchPage.medianViews,
        status: researchPage.status,
        listLimits: researchPage.listLimits,
      },
      intel,
      shots,
      frames,
      sprite: {
        url: "https://storage.example.com/s.webp",
        cols: 6,
        rows: 2,
        cellW: 320,
        cellH: 568,
      },
      snapshots: [{ capturedAt: at, views: 1, likes: null, comments: null, shares: null }],
      task: null,
    };
    expect(ResearchPostDetailSchema.parse(detail)).toEqual(detail);
  });
});

describe("ProfileListing v1", () => {
  it("round-trips a listing", () => {
    const listing = profileListing();
    expect(ProfileListingSchema.parse(listing)).toEqual(listing);
  });

  it("takes at most 200 posts, each once", () => {
    const listing = profileListing();
    const [post] = listing.listed;
    if (post === undefined) throw new Error("the fixture lists posts");
    const many = Array.from({ length: LISTING_LIMITS.posts + 1 }, (_, i) => ({
      ...post,
      id: String(i),
    }));
    expect(ProfileListingSchema.safeParse({ ...listing, listed: many.slice(0, 200) }).success).toBe(
      true,
    );
    expect(ProfileListingSchema.safeParse({ ...listing, listed: many }).success).toBe(false);
    expect(
      issuePaths(ProfileListingSchema.safeParse({ ...listing, listed: [post, post] })),
    ).toEqual(["listed"]);
  });

  it("keeps the source's limits and refuses an unknown kind", () => {
    const listing = profileListing();
    const limited = {
      ...listing,
      profile: { ...listing.profile, platform: "instagram", limits: ["12 newest posts, no dates"] },
    };
    expect(ProfileListingSchema.parse(limited).profile.limits).toEqual([
      "12 newest posts, no dates",
    ]);
    const story = {
      ...listing,
      listed: listing.listed.map((post) => ({ ...post, kind: "story" })),
    };
    expect(issuePaths(ProfileListingSchema.safeParse(story))).toEqual([
      "listed.0.kind",
      "listed.1.kind",
    ]);
  });
});
