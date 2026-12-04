import { describe, expect, it } from "vitest";
import {
  getJobDefinition,
  parseJobPayload,
  parseJobResult,
  RESEARCH_REQUIRED_CM_COMMANDS,
  RESEARCH_TOOLS,
  ResearchRunTargetSchema,
  researchToolRegistry,
  ToolIdSchema,
} from "../src";
import { ids } from "./fixtures";
import { researchIds } from "./research-fixtures";

const list = {
  workspaceId: ids.workspace,
  taskId: researchIds.task,
  tool: "cm.research.page",
  args: { scan: 60, tab: "videos", since: "90d" },
  target: { kind: "profile", platform: "tiktok", handle: "mildly.elsewhere" },
};
const extract = {
  workspaceId: ids.workspace,
  taskId: researchIds.task,
  tool: "cm.extract",
  args: { depth: "full", lang: "en", maxDurationS: 900 },
  target: {
    kind: "url",
    url: "https://www.tiktok.com/@mildly.elsewhere/video/7300000000000000001",
  },
};

function paths(value: unknown): string[] {
  const parsed = parseJobPayload("research.run", value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join("."));
}

describe("research.run", () => {
  it("is a tool-class job of 25 minutes, retried once on a lost lease, with a job token", () => {
    expect(getJobDefinition("research.run")).toMatchObject({
      timeoutMs: 25 * 60_000,
      retry: { maxAttempts: 2, onLeaseExpiry: "requeue" },
      concurrencyClass: "tool",
      mcpAccess: "read_write",
      durableEventKinds: ["status", "log"],
    });
  });

  it("takes a listing of a page and an extraction of a post", () => {
    expect(paths(list)).toEqual([]);
    expect(paths(extract)).toEqual([]);
    expect(paths({ ...list, args: { scan: 10 } })).toEqual([]);
  });

  it("checks each tool's arguments strictly", () => {
    expect(paths({ ...list, args: { scan: 9 } })).toEqual(["args.scan"]);
    expect(paths({ ...list, args: { scan: 201 } })).toEqual(["args.scan"]);
    expect(paths({ ...list, args: { scan: 50, tab: "stories" } })).toEqual(["args.tab"]);
    expect(paths({ ...list, args: { scan: 50, cookies: true } })).toEqual(["args"]);
    expect(paths({ ...extract, args: { depth: "deep" } })).toEqual(["args.depth"]);
    expect(paths({ ...extract, args: { depth: "quick", maxDurationS: 901 } })).toEqual([
      "args.maxDurationS",
    ]);
    expect(paths({ ...extract, args: { depth: "quick", flag: "--deep" } })).toEqual(["args"]);
  });

  it("matches the target to the tool and never lists Facebook with cm", () => {
    expect(paths({ ...list, target: extract.target })).toEqual(["target.kind"]);
    expect(paths({ ...extract, target: list.target })).toEqual(["target.kind"]);
    expect(paths({ ...list, target: { ...list.target, platform: "facebook" } })).toEqual([
      "target.platform",
    ]);
  });

  it("refuses handles that could become a flag or a path, and links off the platforms", () => {
    for (const handle of ["a/b", "--deep", "-x", "a b", "Upper", "../x", ""]) {
      const target = { kind: "profile", platform: "x", handle };
      expect(ResearchRunTargetSchema.safeParse(target).success, handle).toBe(false);
    }
    for (const url of [
      "http://www.tiktok.com/@a/video/1",
      "https://example.com/v/1",
      "file:///etc",
    ]) {
      expect(ResearchRunTargetSchema.safeParse({ kind: "url", url }).success, url).toBe(false);
    }
  });

  it("returns a summary, small data, the cm version and warnings", () => {
    const result = {
      summary: "Listed 60 posts",
      data: { posts: 60 },
      cmVersion: "0.21.0",
      warnings: [{ code: "sprite_skipped", message: "Over the frames budget." }],
    };
    expect(parseJobResult("research.run", result).success).toBe(true);
    const big = { ...result, data: { blob: "a".repeat(64 * 1024) } };
    expect(parseJobResult("research.run", big).success).toBe(false);
  });

  it("names its tools and the cm commands they need with catalogue ids", () => {
    expect(RESEARCH_TOOLS).toEqual(["cm.research.page", "cm.extract"]);
    for (const id of [...RESEARCH_TOOLS, ...RESEARCH_REQUIRED_CM_COMMANDS]) {
      expect(ToolIdSchema.safeParse(id).success, id).toBe(true);
    }
    expect(researchToolRegistry["cm.research.page"]).toMatchObject({
      target: "profile",
      timeoutMs: 10 * 60_000,
      label: "List",
    });
    expect(researchToolRegistry["cm.extract"]).toMatchObject({
      target: "url",
      timeoutMs: 20 * 60_000,
      label: "Extract",
    });
  });
});
