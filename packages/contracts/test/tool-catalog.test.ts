import { createHash } from "node:crypto";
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
  toolCatalogChecksumInput,
} from "../src";
import cmFixture from "./cm-tool-catalog.fixture.json";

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

describe("tool catalogue checksum", () => {
  it("matches what cm tools sync hashes, byte for byte", () => {
    // Written by Content Machine's Go code: json.Marshal of a catalogue whose strings hold
    // characters Go escapes (<, >, &, U+2028) and others it does not (—, “”).
    const parsed = ToolCatalogSchema.parse(JSON.parse(cmFixture.json));
    const input = toolCatalogChecksumInput(parsed);
    expect(input).toBe(cmFixture.json);
    expect(createHash("sha256").update(input, "utf8").digest("hex")).toBe(cmFixture.checksum);
  });

  it("accepts the checksum cm sends and answers what cm reads", () => {
    const publish = catalogTools["tool.publish_catalog"];
    expect(publish.input.parse({ catalog, checksum: "a".repeat(64) }).checksum).toBe(
      "a".repeat(64),
    );
    expect(publish.input.safeParse({ catalog, checksum: "nope" }).success).toBe(false);
    expect(
      publish.output.parse({
        source: "content-machine",
        version: "0.19.0",
        checksum: "a".repeat(64),
        changed: true,
        publishedAt: "2026-12-04T10:00:00.000Z",
      }).changed,
    ).toBe(true);
    expect(
      catalogTools["tool.list"].output.parse({
        source: "content-machine",
        version: null,
        checksum: null,
        publishedAt: null,
        tools: [],
      }).checksum,
    ).toBeNull();
  });
});
