import { describe, expect, it } from "vitest";
import {
  ApproveStudioReviewRequestSchema,
  isStoryboardArtifact,
  latestStudioReviews,
  mcpTools,
  parseStudioStoryboard,
  RequestStudioChangesRequestSchema,
  RequestStudioReviewRequestSchema,
  routes,
  STUDIO_LIMITS,
  StudioGetReviewInputSchema,
  StudioGetReviewOutputSchema,
  StudioRequestReviewInputSchema,
  StudioStageReviewSchema,
  StudioStoryboardSchema,
} from "../src";
import { at, ids, studioReview } from "./fixtures";

describe("stage review contracts", () => {
  it("round-trip a review, open and decided", () => {
    expect(StudioStageReviewSchema.parse(studioReview)).toEqual(studioReview);
    const decided = {
      ...studioReview,
      state: "changes_requested",
      decidedBy: { kind: "user", userId: ids.user, label: "Test User" },
      decidedAt: at,
      decisionNote: "Shorter hook.",
    };
    expect(StudioStageReviewSchema.parse(decided)).toEqual(decided);
    expect(StudioStageReviewSchema.safeParse({ ...studioReview, state: "pending" }).success).toBe(
      false,
    );
    expect(StudioStageReviewSchema.safeParse({ ...studioReview, stage: "editing" }).success).toBe(
      false,
    );
  });

  it("checks a request: a stage, a summary and each artifact once", () => {
    expect(
      RequestStudioReviewRequestSchema.parse({ stage: "script", summary: "  Look at v3  " }),
    ).toEqual({ stage: "script", summary: "Look at v3", artifactIds: [] });
    expect(
      RequestStudioReviewRequestSchema.safeParse({ stage: "script", summary: " " }).success,
    ).toBe(false);
    expect(
      RequestStudioReviewRequestSchema.safeParse({
        stage: "script",
        summary: "x",
        artifactIds: [ids.studioArtifact, ids.studioArtifact],
      }).success,
    ).toBe(false);
    expect(
      RequestStudioReviewRequestSchema.safeParse({
        stage: "script",
        summary: "x".repeat(STUDIO_LIMITS.reviewSummary + 1),
      }).success,
    ).toBe(false);
  });

  it("needs a note to ask for changes but not to approve", () => {
    expect(ApproveStudioReviewRequestSchema.parse({})).toEqual({});
    expect(ApproveStudioReviewRequestSchema.parse({ note: " Good " })).toEqual({ note: "Good" });
    expect(RequestStudioChangesRequestSchema.safeParse({}).success).toBe(false);
    expect(RequestStudioChangesRequestSchema.safeParse({ note: "  " }).success).toBe(false);
    expect(RequestStudioChangesRequestSchema.parse({ note: "Cut beat 3" })).toEqual({
      note: "Cut beat 3",
    });
  });

  it("routes the four review calls", () => {
    expect(routes["studio.reviews.list"]).toMatchObject({
      method: "GET",
      path: "/api/studio/projects/:id/reviews",
    });
    expect(routes["studio.reviews.request"]).toMatchObject({
      method: "POST",
      path: "/api/studio/projects/:id/reviews",
      status: 201,
    });
    expect(routes["studio.reviews.approve"].path).toBe("/api/studio/reviews/:id/approve");
    expect(routes["studio.reviews.requestChanges"].path).toBe(
      "/api/studio/reviews/:id/request-changes",
    );
  });

  it("offers the producer request_review and get_review, among job tokens a project chat's only", () => {
    expect(mcpTools["studio.request_review"]).toMatchObject({
      scope: "mcp:write",
      jobTokens: "project_chat",
    });
    expect(mcpTools["studio.get_review"]).toMatchObject({
      scope: "mcp:read",
      jobTokens: "project_chat",
    });
    expect(
      StudioRequestReviewInputSchema.safeParse({
        studioProjectId: ids.studioProject,
        stage: "script",
        summary: "Ready",
      }).success,
    ).toBe(true);
    expect(
      StudioGetReviewInputSchema.safeParse({
        studioProjectId: ids.studioProject,
        stage: "script",
        waitSeconds: 51,
      }).success,
    ).toBe(false);
    expect(
      StudioGetReviewOutputSchema.parse({ review: null, decided: false, comments: [] }),
    ).toEqual({ review: null, decided: false, comments: [] });
  });

  it("picks each stage's newest round", () => {
    const second = { ...studioReview, id: ids.studioRun, round: 2 };
    const voice = { ...studioReview, id: ids.studioSource, stage: "voice" as const };
    const latest = latestStudioReviews([second, studioReview, voice]);
    expect(latest.get("script")?.round).toBe(2);
    expect(latest.get("voice")?.id).toBe(ids.studioSource);
    expect(latest.has("render")).toBe(false);
  });
});

const storyboard = {
  version: 1,
  title: "How a hole becomes a tunnel",
  aspect: "9:16",
  totalSeconds: 12,
  beats: [
    {
      id: "b1",
      t0: 0,
      t1: 4.5,
      vo: "If you dig a hole, you have a hole.",
      caption: "A HOLE",
      shot: "Shovel hits dirt",
      camera: "Top-down, 24mm, slow push",
      environment: "Backyard at noon",
      fx: "Dirt thud",
      refImageArtifactId: ids.studioArtifact,
      sketchImageArtifactId: null,
    },
    { id: 2, t0: 4.5, t1: 9, vo: "But it caves in.", shot: "Walls crumble", extra: "kept out" },
  ],
};

describe("storyboard contracts", () => {
  it("reads a storyboard leniently: missing text fields are empty, unknown ones dropped", () => {
    const parsed = parseStudioStoryboard(JSON.stringify(storyboard));
    expect(parsed).not.toBeNull();
    expect(parsed?.totalSeconds).toBe(12);
    expect(parsed?.ratio).toBeCloseTo(9 / 16);
    const second = parsed?.beats[1];
    expect(second).toMatchObject({ id: "2", caption: "", camera: "", fx: "" });
    expect(second).not.toHaveProperty("extra");
  });

  it("fills the length from the last beat and the shape from 9:16", () => {
    const { totalSeconds: _total, aspect: _aspect, title: _title, ...rest } = storyboard;
    const parsed = parseStudioStoryboard(JSON.stringify(rest));
    expect(parsed).toMatchObject({ title: "", aspect: "9:16", totalSeconds: 9 });
  });

  it("refuses text that is not a storyboard", () => {
    expect(parseStudioStoryboard("not json")).toBeNull();
    expect(parseStudioStoryboard(JSON.stringify({ ...storyboard, version: 2 }))).toBeNull();
    expect(parseStudioStoryboard(JSON.stringify({ ...storyboard, beats: [] }))).toBeNull();
    expect(
      parseStudioStoryboard(JSON.stringify({ ...storyboard, beats: [{ id: "b1", t0: 5, t1: 2 }] })),
    ).toBeNull();
    expect(StudioStoryboardSchema.safeParse({ ...storyboard, aspect: "tall" }).success).toBe(false);
  });

  it("knows a storyboard artifact by its kind and role", () => {
    expect(isStoryboardArtifact({ kind: "data", role: "storyboard" })).toBe(true);
    expect(isStoryboardArtifact({ kind: "data", role: "storyboard.v2" })).toBe(true);
    expect(isStoryboardArtifact({ kind: "image", role: "analysis.storyboard" })).toBe(false);
    expect(isStoryboardArtifact({ kind: "document", role: "storyboard" })).toBe(false);
    expect(isStoryboardArtifact({ kind: "data", role: "storyboards" })).toBe(false);
  });
});
