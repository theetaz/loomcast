import { describe, expect, it } from "vitest";
import {
  BATCH_RESERVE_MIN_SLOTS,
  CmItemSchema,
  JOB_PRIORITIES,
  JobPrioritySchema,
  jobRegistry,
  parseJobPayload,
  parseJobResult,
} from "../src";
import { ids } from "./fixtures";

const ITEM = "library/tiktok/mildly.elsewhere/7300000000000000001";

const review = {
  workspaceId: ids.workspace,
  studioProjectId: ids.studioProject,
  runId: ids.studioRun,
  analysisRunId: ids.job,
  cmItem: ITEM,
};

const skillRun = {
  workspaceId: ids.workspace,
  studioProjectId: ids.studioProject,
  runId: ids.studioRun,
  purpose: "stage",
  stage: "script",
  skill: { name: "build-ladder", version: 7 },
  instruction: "Make the hook a question.",
  contextArtifactIds: [ids.studioArtifact],
};

describe("studio jobs", () => {
  it("run reviews and skill runs as producer sessions with write access", () => {
    expect(jobRegistry["studio.review"]).toMatchObject({
      timeoutMs: 30 * 60_000,
      retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
      concurrencyClass: "producer",
      mcpAccess: "read_write",
    });
    expect(jobRegistry["studio.run_skill"]).toMatchObject({
      timeoutMs: 30 * 60_000,
      retry: { maxAttempts: 1, onLeaseExpiry: "fail" },
      concurrencyClass: "producer",
      mcpAccess: "read_write",
    });
  });

  it("review only a library item inside library/", () => {
    expect(parseJobPayload("studio.review", review).success).toBe(true);
    for (const cmItem of [
      "library/tiktok/../../etc",
      "library/tiktok/mildly.elsewhere/..",
      "/library/tiktok/a/b",
      "library/TikTok/a/b",
      "library/tiktok/a/b/c",
      "library/tiktok/a b/c",
      "brands/unfolded/content/x",
    ]) {
      expect(CmItemSchema.safeParse(cmItem).success, cmItem).toBe(false);
      expect(parseJobPayload("studio.review", { ...review, cmItem }).success, cmItem).toBe(false);
    }
  });

  it("check a review's result", () => {
    const result = {
      summary: "Checked by eye: 3 of 14 shots changed.",
      data: {
        reviewed: true,
        shots: 14,
        changedShots: 3,
        madeWith: { "3d_render": 9, filmed: 5 },
        reviewOf: ids.job,
        warnings: [{ code: "frames_capped", message: "Only 12 frames per shot." }],
      },
      artifactIds: [ids.studioArtifact],
      cmVersion: "0.20.0",
    };
    expect(parseJobResult("studio.review", result).success).toBe(true);
    expect(
      parseJobResult("studio.review", { ...result, data: { ...result.data, reviewed: false } })
        .success,
    ).toBe(false);
  });

  it("run a stage's skill or the author of a draft, and nothing in between", () => {
    expect(parseJobPayload("studio.run_skill", skillRun).success).toBe(true);
    const draft = {
      ...skillRun,
      purpose: "skill_draft",
      stage: undefined,
      skill: { name: "skill-author", version: 1 },
      draftId: ids.version,
    };
    expect(parseJobPayload("studio.run_skill", draft).success).toBe(true);
    for (const bad of [
      { ...skillRun, stage: undefined },
      { ...skillRun, draftId: ids.version },
      { ...draft, draftId: undefined },
      { ...skillRun, skill: { name: "build-ladder", version: null } },
      { ...skillRun, contextArtifactIds: Array.from({ length: 21 }, () => crypto.randomUUID()) },
      { ...skillRun, contextArtifactIds: [ids.studioArtifact, ids.studioArtifact] },
      { ...skillRun, purpose: "chat" },
    ]) {
      expect(parseJobPayload("studio.run_skill", bad).success).toBe(false);
    }
    expect(
      parseJobResult("studio.run_skill", {
        summary: "Wrote Script v4.",
        data: { scriptArtifactId: ids.studioArtifact },
        artifactIds: [ids.studioArtifact],
      }).success,
    ).toBe(true);
  });

  it("claim interactive work first and leave a tool slot for it", () => {
    expect(JOB_PRIORITIES).toEqual({ interactive: 0, followUp: 5, batch: 10 });
    for (const priority of Object.values(JOB_PRIORITIES)) {
      expect(JobPrioritySchema.parse(priority)).toBe(priority);
    }
    expect(JobPrioritySchema.safeParse(-1).success).toBe(false);
    expect(BATCH_RESERVE_MIN_SLOTS).toBe(2);
  });
});
