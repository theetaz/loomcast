import { describe, expect, it } from "vitest";
import {
  catalogTools,
  RUNNABLE_TOOLS,
  routes,
  TOOL_CATALOG_MAX_BYTES,
  ToolCatalogResponseSchema,
  ToolCatalogSchema,
  ToolEntrySchema,
  ToolIdSchema,
} from "../src";

const entry = {
  id: "cm.analyze",
  usage: "cm analyze <url|item-dir|video-file>",
  aliases: ["analyse"],
  group: "analyze",
  status: "done",
  summary: "Breaks a video down shot by shot.",
  descriptionMd: null,
  flags: [{ name: "no-ocr", short: null, type: "bool", default: null, description: "Skip OCR." }],
  subcommands: [{ id: "cm.analyze.review", usage: "cm analyze review <dir>", summary: "Review." }],
  outputs: ["analysis/workflow.md"],
  needs: ["ffmpeg"],
  docs: "docs/analyze.md",
} as const;

const catalog = {
  source: "content-machine",
  version: "0.19.0",
  groups: [{ id: "analyze", title: "Analyse", description: "Shot by shot." }],
  tools: [entry],
  dependencies: [
    {
      id: "ffmpeg",
      name: "ffmpeg / ffprobe",
      kind: "binary",
      summary: "Cuts and measures video.",
      usedBy: ["cm.analyze"],
      url: "https://ffmpeg.org",
    },
  ],
};

describe("tool catalogue", () => {
  it("names tools by their command path", () => {
    for (const id of ["cm", "cm.say", "cm.voice.clone", "cm.post.schedule", "blender"]) {
      expect(ToolIdSchema.safeParse(id).success, id).toBe(true);
    }
    for (const id of ["cm say", "CM.say", "cm..say", ".cm", "a.b.c.d.e.f"]) {
      expect(ToolIdSchema.safeParse(id).success, id).toBe(false);
    }
    for (const tool of RUNNABLE_TOOLS) {
      expect(ToolIdSchema.safeParse(tool).success, tool).toBe(true);
    }
  });

  it("accepts a published catalogue and refuses another source", () => {
    expect(ToolCatalogSchema.parse(catalog)).toEqual(catalog);
    expect(ToolCatalogSchema.safeParse({ ...catalog, source: "other" }).success).toBe(false);
    expect(ToolEntrySchema.safeParse({ ...entry, status: "beta" }).success).toBe(false);
  });

  it("refuses repeated ids, unlisted groups and more than 512 KiB", () => {
    expect(ToolCatalogSchema.safeParse({ ...catalog, tools: [entry, entry] }).success).toBe(false);
    expect(
      ToolCatalogSchema.safeParse({ ...catalog, tools: [{ ...entry, group: "audio" }] }).success,
    ).toBe(false);
    const big = Array.from({ length: 200 }, (_, index) => ({
      ...entry,
      id: `cm.tool${index}`,
      descriptionMd: "x".repeat(3_000),
    }));
    expect(JSON.stringify({ ...catalog, tools: big }).length).toBeGreaterThan(
      TOOL_CATALOG_MAX_BYTES,
    );
    expect(ToolCatalogSchema.safeParse({ ...catalog, tools: big }).success).toBe(false);
  });

  it("answers null before the first catalogue", () => {
    expect(ToolCatalogResponseSchema.parse({ catalog: null })).toEqual({ catalog: null });
    expect(routes["tools.catalog"].path).toBe("/api/tools");
  });

  it("lets only the owner's tokens publish a catalogue", () => {
    expect(catalogTools["tool.publish_catalog"].jobTokens).toBe("deny");
    expect(catalogTools["tool.publish_catalog"].scope).toBe("mcp:write");
    expect(catalogTools["tool.list"].workspaceBinding).toBe("none");
    expect(
      catalogTools["skill.list"].input.safeParse({ produces: "carousel", workspaceId: "maths" })
        .success,
    ).toBe(true);
    expect(catalogTools["skill.list"].input.safeParse({ produces: "podcast" }).success).toBe(false);
  });
});
