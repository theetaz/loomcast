import { describe, expect, it } from "vitest";
import {
  CreateStudioRunRequestSchema,
  CreateStudioSourceRequestSchema,
  CreditsSchema,
  getJobDefinition,
  HelloSchema,
  isStudioSourceUrl,
  parseJobPayload,
  parseJobResult,
  parseToolArgs,
  RUNNABLE_TOOLS,
  type RunnableTool,
  toolArgsJsonSchema,
  toolRegistry,
} from "../src";
import { ids } from "./fixtures";

describe("isStudioSourceUrl", () => {
  it.each([
    "https://www.instagram.com/reel/DAbc123/",
    "https://instagram.com/p/DAbc123/",
    "https://m.facebook.com/watch/?v=123",
    "https://www.facebook.com/reel/123",
    "https://fb.watch/abcDEF/",
    "https://www.threads.net/@someone/post/DAbc",
    "https://www.threads.com/@someone/post/DAbc",
    "https://www.tiktok.com/@someone/video/7300000000000000001",
    "https://m.youtube.com/shorts/abcdEFGHijk",
    "https://youtu.be/abcdEFGHijk",
    "https://x.com/someone/status/1",
    "https://twitter.com/someone/status/1",
    "https://WWW.INSTAGRAM.COM/reel/DAbc123/",
  ])("accepts %s", (url) => {
    expect(isStudioSourceUrl(url)).toBe(true);
  });

  it.each([
    ["plain http", "http://www.instagram.com/reel/DAbc123/"],
    ["no scheme", "instagram.com/reel/DAbc123/"],
    ["credentials", "https://user:pass@www.instagram.com/reel/DAbc123/"],
    ["a user only", "https://user@instagram.com/reel/DAbc123/"],
    ["a port", "https://www.instagram.com:8443/reel/DAbc123/"],
    ["a look-alike suffix", "https://instagram.com.example.net/reel/DAbc123/"],
    ["a look-alike prefix", "https://evilinstagram.com/reel/DAbc123/"],
    ["another subdomain", "https://api.instagram.com/reel/DAbc123/"],
    ["an unlisted platform", "https://vimeo.com/123"],
    ["a host in the fragment", "https://example.com/#https://www.instagram.com/reel/x"],
    ["a host in the path", "https://example.com/www.instagram.com/reel/x"],
    ["a javascript link", "javascript:alert(1)//instagram.com"],
    ["a missing slash", "https:instagram.com/reel/DAbc123/"],
    ["backslashes", "https:\\\\instagram.com\\reel"],
    ["spaces around", " https://www.instagram.com/reel/DAbc123/"],
    ["nothing", ""],
    ["too long", `https://www.instagram.com/${"a".repeat(2_100)}`],
  ])("refuses %s", (_label, url) => {
    expect(isStudioSourceUrl(url)).toBe(false);
  });

  it("is what a link source must pass", () => {
    expect(CreateStudioSourceRequestSchema.safeParse({ url: "https://vimeo.com/1" }).success).toBe(
      false,
    );
    expect(
      CreateStudioSourceRequestSchema.safeParse({ url: "https://youtu.be/abcdEFGHijk" }).success,
    ).toBe(true);
  });
});

describe("tool registry", () => {
  const VALID: { [T in RunnableTool]: Record<string, unknown> } = {
    "cm.download": { infoOnly: true, force: false },
    "cm.decode": { force: true, interval: 0.5, maxFrames: 24 },
    "cm.analyze": { lang: "zh", force: true, noOcr: true, noStems: false },
  };

  it.each(RUNNABLE_TOOLS)("%s accepts only its own keys and typed values", (tool) => {
    expect(parseToolArgs(tool, {}).success).toBe(true);
    expect(parseToolArgs(tool, VALID[tool]).success).toBe(true);
    expect(parseToolArgs(tool, { ...VALID[tool], extra: true }).success).toBe(false);
    expect(parseToolArgs(tool, { deep: true }).success).toBe(false);
    expect(parseToolArgs(tool, { cookies: "browser" }).success).toBe(false);
    const [first] = Object.keys(VALID[tool]);
    expect(parseToolArgs(tool, { [first ?? "force"]: "--deep" }).success).toBe(false);
  });

  it.each(RUNNABLE_TOOLS)("%s describes itself and has only typed, bounded arguments", (tool) => {
    const definition = toolRegistry[tool];
    expect(definition.label.length).toBeGreaterThan(0);
    expect(definition.description.length).toBeGreaterThan(0);
    expect(definition.timeoutMs).toBeGreaterThan(0);
    expect(definition.timeoutMs).toBeLessThanOrEqual(getJobDefinition("tool.run").timeoutMs);
    const schema = toolArgsJsonSchema(tool) as {
      additionalProperties?: unknown;
      properties?: Record<string, { type?: string; enum?: unknown[] }>;
    };
    expect(schema.additionalProperties).toBe(false);
    for (const [name, property] of Object.entries(schema.properties ?? {})) {
      expect(property.type === "string" && property.enum === undefined, name).toBe(false);
    }
  });

  it("bounds the numbers", () => {
    expect(parseToolArgs("cm.decode", { interval: 0.1 }).success).toBe(false);
    expect(parseToolArgs("cm.decode", { maxFrames: 201 }).success).toBe(false);
    expect(parseToolArgs("cm.decode", { maxFrames: 2.5 }).success).toBe(false);
    expect(parseToolArgs("cm.analyze", { lang: "fr" }).success).toBe(false);
  });

  it("checks a run request against the tool's arguments", () => {
    expect(
      CreateStudioRunRequestSchema.safeParse({ tool: "cm.analyze", sourceId: ids.studioSource })
        .success,
    ).toBe(true);
    expect(CreateStudioRunRequestSchema.safeParse({ tool: "cm.post.schedule" }).success).toBe(
      false,
    );
    const wrong = CreateStudioRunRequestSchema.safeParse({
      tool: "cm.analyze",
      args: { noOcr: "yes" },
    });
    expect(wrong.success).toBe(false);
    expect(wrong.error?.issues[0]?.path).toEqual(["args", "noOcr"]);
    expect(
      CreateStudioRunRequestSchema.safeParse({ tool: "cm.decode", args: { lang: "en" } }).success,
    ).toBe(false);
  });
});

describe("the tool.run job", () => {
  const payload = {
    workspaceId: ids.workspace,
    studioProjectId: ids.studioProject,
    runId: ids.studioRun,
    tool: "cm.analyze",
    args: { noStems: true },
    target: { kind: "url", url: "https://www.instagram.com/reel/DAbc123/" },
  };

  it("takes a link, an asset or nothing as its target", () => {
    expect(parseJobPayload("tool.run", payload).success).toBe(true);
    expect(
      parseJobPayload("tool.run", {
        ...payload,
        target: { kind: "asset", assetId: ids.asset, filename: "clip.mp4" },
      }).success,
    ).toBe(true);
    for (const target of [
      { kind: "url", url: "https://vimeo.com/1" },
      { kind: "asset", assetId: ids.asset, filename: "../../etc/passwd" },
      { kind: "asset", assetId: ids.asset, filename: "a\nb.mp4" },
      { kind: "file", path: "/tmp/x" },
    ]) {
      expect(parseJobPayload("tool.run", { ...payload, target }).success).toBe(false);
    }
  });

  it("refuses the arguments of another tool and a source-less run of a source tool", () => {
    expect(parseJobPayload("tool.run", { ...payload, args: { maxFrames: 10 } }).success).toBe(
      false,
    );
    expect(
      parseJobPayload("tool.run", { ...payload, tool: "cm.decode", args: { maxFrames: 10 } })
        .success,
    ).toBe(true);
    expect(parseJobPayload("tool.run", { ...payload, target: { kind: "none" } }).success).toBe(
      false,
    );
    expect(parseJobPayload("tool.run", { ...payload, tool: "cm.say" }).success).toBe(false);
  });

  it("caps the result's data", () => {
    const result = {
      summary: "cm analyze finished: 14 shots, 71 s.",
      data: { shots: 14, durationMs: 71_000, reviewed: false },
      artifactIds: [ids.studioArtifact],
      cmVersion: "0.19.0",
    };
    expect(parseJobResult("tool.run", result).success).toBe(true);
    expect(
      parseJobResult("tool.run", { ...result, data: { blob: "x".repeat(70 * 1024) } }).success,
    ).toBe(false);
    expect(parseJobResult("tool.run", { ...result, summary: " " }).success).toBe(false);
  });

  it("runs in its own concurrency class with upload access", () => {
    const definition = getJobDefinition("tool.run");
    expect(definition.concurrencyClass).toBe("tool");
    expect(definition.mcpAccess).toBe("read_write");
    expect(definition.retry).toEqual({ maxAttempts: 2, onLeaseExpiry: "requeue" });
  });

  it("is never handed to an agent that advertises no tool credits", () => {
    expect(CreditsSchema.parse({ producer: 1, render: 1 })).toEqual({
      producer: 1,
      render: 1,
      tool: 0,
    });
    const hello = HelloSchema.parse({
      v: 1,
      id: "01JE0000000000000000000000",
      type: "hello",
      ts: "2026-12-01T00:00:00.000Z",
      payload: {
        protocol: 1,
        agentVersion: "0.1.0",
        platform: "darwin-arm64",
        jobTypes: ["producer.chat"],
        credits: { producer: 1, render: 1 },
        resume: [],
      },
    });
    expect(hello.payload.credits.tool).toBe(0);
  });
});
