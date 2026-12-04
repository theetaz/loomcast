import {
  DevicesCapacitySchema,
  SKILL_DRAFT_STATUSES,
  SkillDraftCheckSchema,
  SkillDraftSchema,
  SkillDraftSummarySchema,
  SkillFilesSchema,
  SkillManifestSchema,
  STUDIO_ERROR_KINDS,
  STUDIO_WAIT_REASONS,
  StudioArtifactDetailSchema,
  StudioRunSchema,
} from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { skillDraftsSeed, toSkillDraftSummary } from "@/mocks/skill-drafts";
import { studioRunsSeed } from "@/mocks/studio-runs";

const WORKSPACE = "0b1c2d3e-4f50-4612-8a7b-9c0d1e2f3a4b";
const NOW = Date.parse("2026-12-01T12:00:00.000Z");

describe("phase 2 run fixtures", () => {
  const seed = studioRunsSeed(WORKSPACE, NOW);

  it("follow the contracts", () => {
    const runs = [
      ...Object.values(seed.waiting),
      ...Object.values(seed.failed),
      seed.review,
      seed.reviewDone,
      seed.skill,
      seed.withWarnings,
    ];
    for (const run of runs) expect(StudioRunSchema.parse(run)).toEqual(run);
    for (const artifact of seed.scripts) StudioArtifactDetailSchema.parse(artifact);
    for (const capacity of Object.values(seed.capacity)) DevicesCapacitySchema.parse(capacity);
    expect(new Set(runs.map((run) => run.id)).size).toBe(runs.length);
  });

  it("cover every wait reason, error kind and run kind", () => {
    expect(Object.keys(seed.waiting).sort()).toEqual([...STUDIO_WAIT_REASONS].sort());
    for (const [reason, run] of Object.entries(seed.waiting)) {
      expect(run).toMatchObject({ status: "queued", wait: { reason } });
    }
    expect(Object.keys(seed.failed).sort()).toEqual([...STUDIO_ERROR_KINDS].sort());
    for (const [kind, run] of Object.entries(seed.failed)) {
      expect(run).toMatchObject({ status: "failed", error: { code: kind } });
    }
    expect([seed.review.kind, seed.skill.kind, seed.withWarnings.kind]).toEqual([
      "review",
      "skill",
      "tool",
    ]);
    expect(seed.withWarnings.warnings).toHaveLength(2);
    expect(seed.capacity.none.devices).toHaveLength(0);
    expect(seed.capacity.two.devices.map((device) => device.cm)).toContain(null);
  });

  it("number script versions per role and pin the final copy", () => {
    const drafts = seed.scripts.filter((artifact) => artifact.role === "script.draft");
    expect(drafts.map((artifact) => artifact.position)).toEqual([0, 1, 2]);
    expect(seed.scripts.find((artifact) => artifact.role === "script.final")?.pinned).toBe(true);
  });
});

describe("skill draft fixtures", () => {
  const seed = skillDraftsSeed(WORKSPACE, "unfolded", NOW);

  it("follow the contracts, with valid files and manifests", () => {
    for (const draft of seed.drafts) {
      expect(SkillDraftSchema.parse(draft)).toEqual(draft);
      SkillDraftSummarySchema.parse(toSkillDraftSummary(draft));
      if (draft.files.length > 0) {
        SkillFilesSchema.parse(draft.files);
        const manifest = draft.files.find((file) => file.path === "skill.json");
        expect(SkillManifestSchema.parse(JSON.parse(manifest?.content ?? "{}")).name).toBe(
          draft.name,
        );
      }
    }
    for (const checks of Object.values(seed.checks)) {
      for (const check of checks) SkillDraftCheckSchema.parse(check);
    }
  });

  it("hold one draft per status, every name starting with the workspace's slug", () => {
    expect(seed.drafts.map((draft) => draft.status)).toEqual([...SKILL_DRAFT_STATUSES]);
    for (const draft of seed.drafts) expect(draft.name.startsWith("unfolded-")).toBe(true);
    const levels = Object.values(seed.checks).flatMap((checks) => checks.map((c) => c.level));
    expect(new Set(levels)).toEqual(new Set(["ok", "warning", "error"]));
  });
});
