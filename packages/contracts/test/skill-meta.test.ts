import { describe, expect, it } from "vitest";
import {
  deriveSkillScope,
  EMPTY_SKILL_META,
  isUsableSkillOutput,
  missingSamplePaths,
  routes,
  SKILL_OUTPUT_TYPES,
  SkillCatalogEntrySchema,
  SkillManifestSchema,
  SkillMetaSchema,
  SkillSamplesSchema,
  skillMetaFromManifest,
  skillOutputFormat,
  skillOutputGroup,
} from "../src";
import { at, ids } from "./fixtures";

const OLD = {
  name: "unfolded-explainer-reel",
  kind: "recipe",
  description: "Make an Unfolded Science explainer reel end to end.",
} as const;

const FULL = {
  ...OLD,
  produces: { type: "reel", label: "Explainer reel" },
  stages: ["scheduled", "research", "script", "voice", "visuals", "render", "checks"],
  tools: ["cm.say", "cm.sfx", "cm.reel.check", "cm.post.schedule", "threejs-renderer", "blender"],
  inputs: ["A machine or mechanism", "Sourced facts (FACTS.md)"],
  origin: "ours",
  samples: [
    { title: "B-2 Spirit script", path: "samples/b2-spirit-voiceover.txt" },
    { title: "B-2 Spirit on Instagram", url: "https://www.instagram.com/reel/DAbc123/" },
  ],
};

describe("skill manifest", () => {
  it("accepts the old three-field form and the declared fields", () => {
    expect(SkillManifestSchema.parse(OLD)).toEqual(OLD);
    expect(SkillManifestSchema.parse(FULL).produces).toEqual(FULL.produces);
  });

  it("rejects an unknown output type or stage, and repeated stages", () => {
    const bad = [
      { ...FULL, produces: { type: "podcast", label: "Podcast" } },
      { ...FULL, produces: { type: "reel", label: "" } },
      { ...FULL, stages: ["research", "editing"] },
      { ...FULL, stages: ["research", "research"] },
      { ...FULL, tools: ["cm say"] },
      { ...FULL, origin: "theirs" },
    ];
    for (const manifest of bad) {
      expect(SkillManifestSchema.safeParse(manifest).success).toBe(false);
    }
  });

  it("takes at most 12 samples, each with a path or a url", () => {
    const sample = { title: "A sample", url: "https://example.com/a" };
    expect(
      SkillManifestSchema.safeParse({ ...FULL, samples: Array(12).fill(sample) }).success,
    ).toBe(true);
    expect(
      SkillManifestSchema.safeParse({ ...FULL, samples: Array(13).fill(sample) }).success,
    ).toBe(false);
    for (const wrong of [
      { title: "Both", path: "samples/a.txt", url: "https://example.com/a" },
      { title: "Neither" },
      { title: "Escape", path: "../secrets.txt" },
      { title: "Plain http", url: "http://example.com/a" },
    ]) {
      expect(SkillManifestSchema.safeParse({ ...FULL, samples: [wrong] }).success).toBe(false);
    }
  });

  it("stores the meta with stages in step order, and the empty meta without a manifest", () => {
    const meta = skillMetaFromManifest(SkillManifestSchema.parse(FULL));
    expect(meta.stages).toEqual([
      "research",
      "script",
      "voice",
      "visuals",
      "render",
      "checks",
      "scheduled",
    ]);
    expect(meta.origin).toBe("ours");
    expect(skillMetaFromManifest(SkillManifestSchema.parse(OLD))).toEqual(EMPTY_SKILL_META);
    expect(skillMetaFromManifest(null)).toEqual(EMPTY_SKILL_META);
    expect(SkillMetaSchema.parse({})).toEqual(EMPTY_SKILL_META);
  });

  it("finds declared sample paths that are not files of the skill", () => {
    const meta = skillMetaFromManifest(SkillManifestSchema.parse(FULL));
    expect(missingSamplePaths(meta, [{ path: "SKILL.md" }, { path: "skill.json" }])).toEqual([
      "samples/b2-spirit-voiceover.txt",
    ]);
    expect(missingSamplePaths(meta, [{ path: "samples/b2-spirit-voiceover.txt" }])).toEqual([]);
  });
});

describe("skill output types", () => {
  it("group every type and map post types to post formats", () => {
    for (const type of SKILL_OUTPUT_TYPES) {
      expect(skillOutputGroup(type)).toBeTruthy();
    }
    expect(skillOutputGroup("carousel")).toBe("posts");
    expect(skillOutputGroup("voiceover")).toBe("parts");
    expect(skillOutputGroup("analysis")).toBe("findings");
    expect(skillOutputGroup("router")).toBe("operations");
    expect(skillOutputFormat("carousel")).toBe("carousel");
    expect(skillOutputFormat("script")).toBeNull();
    expect(isUsableSkillOutput("router")).toBe(false);
    expect(isUsableSkillOutput("automation")).toBe(false);
    expect(isUsableSkillOutput("reel")).toBe(true);
  });
});

describe("skill scope", () => {
  const slugs = ["unfolded", "maths", "maths-is-beautiful"];

  it("is derived from the name and the origin", () => {
    expect(deriveSkillScope("unfolded-explainer-reel", "ours", slugs)).toEqual({
      scope: "workspace",
      workspaceSlug: "unfolded",
    });
    expect(deriveSkillScope("maths-is-beautiful-fourier-reel", null, slugs)).toEqual({
      scope: "workspace",
      workspaceSlug: "maths-is-beautiful",
    });
    expect(deriveSkillScope("unfoldedreel", null, slugs).scope).toBe("shared");
    expect(deriveSkillScope("build-ladder", "ours", slugs).scope).toBe("shared");
    expect(deriveSkillScope("unfolded-browser", "upstream", slugs).scope).toBe("vendor");
  });
});

describe("skill catalogue answers", () => {
  const summary = {
    id: ids.skill,
    name: "build-ladder",
    kind: "skill",
    description: "If you… But… So… scripts.",
    latestVersion: 7,
    checksum: "c".repeat(64),
    updatedAt: at,
  };

  it("read an old summary with the declared fields left at their defaults", () => {
    expect(SkillCatalogEntrySchema.parse(summary)).toEqual({
      ...summary,
      produces: null,
      stages: [],
      tools: [],
      inputs: [],
      origin: null,
      scope: "shared",
      workspaceSlug: null,
      usage: null,
      sampleStrip: null,
    });
  });

  it("carry produced and declared samples", () => {
    const samples = {
      produced: [
        {
          itemId: ids.item,
          workspaceId: ids.workspace,
          workspaceSlug: "unfolded",
          title: "How a hole becomes a tunnel",
          format: "reel",
          itemState: "published",
          preview: { assetId: ids.poster, type: "image" },
          permalink: "https://www.instagram.com/reel/DAbc123/",
          views: 12_000,
          publishedAt: at,
          steps: ["script"],
          lastUsedAt: at,
        },
      ],
      declared: [{ title: "B-2 script", path: "samples/b2.txt", url: null, text: "If you…" }],
    };
    expect(SkillSamplesSchema.parse(samples)).toEqual(samples);
    expect(routes["skills.samples"].path).toBe("/api/skills/:name/samples");
  });
});
