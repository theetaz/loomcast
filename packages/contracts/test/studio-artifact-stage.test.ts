import { describe, expect, it } from "vitest";
import { deriveArtifactStage, StudioAddArtifactInputSchema, stageOfArtifactRole } from "../src";

const ID = "4f7c2d4e-8b1a-4c3e-9f00-1a2b3c4d5e6f";

describe("stageOfArtifactRole", () => {
  it.each([
    ["analysis.workflow", "research"],
    ["research.breakdown", "research"],
    ["script.draft", "script"],
    ["script.final", "script"],
    ["storyboard", "script"],
    ["storyboard.beats", "script"],
    ["voice.take", "voice"],
    ["visuals.board", "visuals"],
    ["look.palette", "visuals"],
    ["still.hero", "visuals"],
    ["render.final", "render"],
    ["checks.report", "checks"],
    ["reelcheck.summary", "checks"],
  ] as const)("files %s under %s", (role, stage) => {
    expect(stageOfArtifactRole(role)).toBe(stage);
  });

  it("knows no stage for other roles", () => {
    expect(stageOfArtifactRole("decode.frames")).toBeNull();
    expect(stageOfArtifactRole("notes.idea")).toBeNull();
    expect(stageOfArtifactRole("upload")).toBeNull();
    // A prefix only matches a whole word.
    expect(stageOfArtifactRole("scripted.thing")).toBeNull();
    expect(stageOfArtifactRole("storyboards")).toBeNull();
  });
});

describe("deriveArtifactStage", () => {
  it("prefers the run's stage", () => {
    expect(deriveArtifactStage({ role: "analysis.workflow", runStage: "visuals" })).toBe("visuals");
  });

  it("falls back to the role when the run has no valid stage", () => {
    expect(deriveArtifactStage({ role: "script.draft", runStage: null })).toBe("script");
    expect(deriveArtifactStage({ role: "script.draft", runStage: "nope" })).toBe("script");
    expect(deriveArtifactStage({ role: "decode.frames" })).toBeNull();
  });
});

describe("artifact stage inputs", () => {
  it("lets studio.add_artifact name a stage", () => {
    const base = { studioProjectId: ID, kind: "document", role: "notes.x", title: "T", text: "x" };
    expect(StudioAddArtifactInputSchema.parse({ ...base, stage: "voice" }).stage).toBe("voice");
    expect(StudioAddArtifactInputSchema.parse(base).stage).toBeUndefined();
    expect(StudioAddArtifactInputSchema.safeParse({ ...base, stage: "edit" }).success).toBe(false);
  });
});
