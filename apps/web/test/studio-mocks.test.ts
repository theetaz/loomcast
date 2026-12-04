import {
  StudioArtifactDetailSchema,
  StudioCommentSchema,
  StudioNoteSchema,
  StudioProjectDetailSchema,
  StudioProjectSchema,
  StudioRunSchema,
  StudioSourceSchema,
} from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { STUDIO_MOCK_IDS, studioProjectDetail, studioSeed } from "@/mocks/studio";

const WORKSPACE = "0b1c2d3e-4f50-4612-8a7b-9c0d1e2f3a4b";

describe("studio mock fixtures", () => {
  const studio = studioSeed(WORKSPACE, Date.parse("2026-12-01T12:00:00.000Z"));

  it("follow the contracts", () => {
    for (const project of studio.projects) StudioProjectSchema.parse(project);
    for (const source of studio.sources) StudioSourceSchema.parse(source);
    for (const run of studio.runs) StudioRunSchema.parse(run);
    for (const artifact of studio.artifacts) StudioArtifactDetailSchema.parse(artifact);
    for (const note of studio.notes) StudioNoteSchema.parse(note);
    for (const comment of studio.comments) StudioCommentSchema.parse(comment);
    const detail = studioProjectDetail(studio, STUDIO_MOCK_IDS.tunnel);
    expect(
      StudioProjectDetailSchema.parse({ ...detail, items: [] }).artifacts[0],
    ).not.toHaveProperty("text");
  });

  it("cover every run state and artifact kind", () => {
    expect(new Set(studio.runs.map((run) => run.status))).toEqual(
      new Set(["queued", "running", "succeeded", "failed", "cancelled"]),
    );
    expect(studio.runs.some((run) => run.executor === "external")).toBe(true);
    expect(new Set(studio.artifacts.map((artifact) => artifact.kind))).toEqual(
      new Set(["document", "data", "image", "audio", "video", "file"]),
    );
    expect(new Set(studio.projects.map((project) => project.status))).toEqual(
      new Set(["active", "done", "archived"]),
    );
  });

  it("count each project's rows and show its newest active run", () => {
    const tunnel = studio.projects.find((project) => project.id === STUDIO_MOCK_IDS.tunnel);
    expect(tunnel?.counts).toEqual({
      sources: 2,
      runs: 4,
      activeRuns: 2,
      artifacts: 7,
      notes: 1,
      openComments: 2,
    });
    expect(tunnel?.activeRun?.id).toBe(STUDIO_MOCK_IDS.decodeQueued);
    expect(studioProjectDetail(studio, "missing")).toBeUndefined();
  });
});
