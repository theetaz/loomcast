import type { ResearchRunTarget } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { profileUrlFor } from "../src/tools/profile-url";
import { CM_OUTPUT_FLAGS, FORBIDDEN_CM_FLAGS, ToolArgsError } from "../src/tools/registry";
import { type RESEARCH_COMMANDS, researchArgv } from "../src/tools/research-registry";

const OUT = [...CM_OUTPUT_FLAGS];
const POST = "https://www.tiktok.com/@blendmaker/video/7301234567890";
const tiktok: ResearchRunTarget = { kind: "profile", platform: "tiktok", handle: "blendmaker" };
const post: ResearchRunTarget = { kind: "url", url: POST };

/** Every combination of the given optional values. */
function combinations(fields: Record<string, readonly unknown[]>): Record<string, unknown>[] {
  let result: Record<string, unknown>[] = [{}];
  for (const [key, values] of Object.entries(fields)) {
    result = result.flatMap((partial) =>
      [undefined, ...values].map((value) =>
        value === undefined ? partial : { ...partial, [key]: value },
      ),
    );
  }
  return result;
}

describe("research argument vectors", () => {
  it("lists a page exactly as spec 6b writes it", () => {
    expect(researchArgv("cm.research.page", { scan: 50 }, tiktok)).toEqual([
      "research",
      "page",
      "--pipeline",
      "list",
      "--scan=50",
      ...OUT,
      "--",
      "https://www.tiktok.com/@blendmaker",
    ]);
    expect(
      researchArgv("cm.research.page", { scan: 200, tab: "reels", since: "90d" }, tiktok),
    ).toEqual([
      "research",
      "page",
      "--pipeline",
      "list",
      "--scan=200",
      "--tab=reels",
      "--since=90d",
      ...OUT,
      "--",
      "https://www.tiktok.com/@blendmaker",
    ]);
  });

  it("extracts a post exactly as spec 6b writes it, always cleaning up", () => {
    expect(researchArgv("cm.extract", { depth: "quick" }, post)).toEqual([
      "extract",
      "--depth=quick",
      "--cleanup=all",
      ...OUT,
      "--",
      POST,
    ]);
    expect(
      researchArgv("cm.extract", { depth: "full", lang: "zh", maxDurationS: 900 }, post),
    ).toEqual([
      "extract",
      "--depth=full",
      "--lang=zh",
      "--max-duration=900",
      "--cleanup=all",
      ...OUT,
      "--",
      POST,
    ]);
  });

  it("builds a vector for every argument combination, target last after --", () => {
    const cases: [keyof typeof RESEARCH_COMMANDS, Record<string, unknown>, ResearchRunTarget][] = [
      ...combinations({
        tab: ["all", "posts", "reels", "videos", "shorts"],
        since: ["30d", "90d", "365d"],
      }).flatMap((args) =>
        [10, 200].map(
          (scan) =>
            ["cm.research.page", { ...args, scan }, tiktok] as [
              "cm.research.page",
              Record<string, unknown>,
              ResearchRunTarget,
            ],
        ),
      ),
      ...combinations({ lang: ["en", "zh"], maxDurationS: [30, 900] }).flatMap((args) =>
        (["quick", "full"] as const).map(
          (depth) =>
            ["cm.extract", { ...args, depth }, post] as [
              "cm.extract",
              Record<string, unknown>,
              ResearchRunTarget,
            ],
        ),
      ),
    ];
    expect(cases).toHaveLength(48 + 18);
    for (const [tool, args, target] of cases) {
      const argv = researchArgv(tool, args, target);
      const dashes = argv.indexOf("--");
      expect(dashes).toBe(argv.length - 2);
      expect(argv.slice(dashes - OUT.length, dashes)).toEqual(OUT);
      for (const flag of FORBIDDEN_CM_FLAGS) {
        expect(argv.some((value) => value === flag || value.startsWith(`${flag}=`))).toBe(false);
      }
      for (const value of Object.values(args)) {
        expect(argv.some((option) => option.endsWith(`=${String(value)}`))).toBe(true);
      }
    }
  });

  it("refuses arguments outside the tool's schema", () => {
    const bad: [keyof typeof RESEARCH_COMMANDS, unknown, ResearchRunTarget][] = [
      ["cm.research.page", {}, tiktok],
      ["cm.research.page", { scan: 9 }, tiktok],
      ["cm.research.page", { scan: 201 }, tiktok],
      ["cm.research.page", { scan: 50, tab: "stories" }, tiktok],
      ["cm.research.page", { scan: 50, deep: true }, tiktok],
      ["cm.extract", {}, post],
      ["cm.extract", { depth: "deep" }, post],
      ["cm.extract", { depth: "full", maxDurationS: 901 }, post],
      ["cm.extract", { depth: "full", cookies: "chrome" }, post],
    ];
    for (const [tool, args, target] of bad) {
      expect(() => researchArgv(tool, args, target)).toThrow(ToolArgsError);
    }
  });

  it("refuses a target the tool does not run on, or a link that is not a public post", () => {
    expect(() => researchArgv("cm.research.page", { scan: 50 }, post)).toThrow(ToolArgsError);
    expect(() => researchArgv("cm.extract", { depth: "quick" }, tiktok)).toThrow(ToolArgsError);
    expect(() =>
      researchArgv("cm.extract", { depth: "quick" }, { kind: "url", url: "file:///etc/passwd" }),
    ).toThrow(ToolArgsError);
    expect(() =>
      researchArgv(
        "cm.extract",
        { depth: "quick" },
        { kind: "url", url: "https://evil.example/@a/video/1" },
      ),
    ).toThrow(ToolArgsError);
  });
});

describe("profile URLs", () => {
  it("builds each platform's profile URL from the stored handle", () => {
    expect(profileUrlFor("tiktok", "blendmaker")).toBe("https://www.tiktok.com/@blendmaker");
    expect(profileUrlFor("youtube", "mkbhd")).toBe("https://www.youtube.com/@mkbhd");
    expect(profileUrlFor("x", "nasa")).toBe("https://x.com/nasa");
    expect(profileUrlFor("instagram", "natgeo")).toBe("https://www.instagram.com/natgeo/");
    expect(profileUrlFor("threads", "zuck")).toBe("https://www.threads.net/@zuck");
    expect(profileUrlFor("instagram", "mildly.elsewhere")).toBe(
      "https://www.instagram.com/mildly.elsewhere/",
    );
  });

  it("refuses a handle with a slash, a flag, a space or another unsafe form", () => {
    for (const handle of [
      "a/b",
      "../etc",
      "--deep",
      "-x",
      "two words",
      "tab\there",
      "",
      ".",
      "..",
      "UpperCase",
      "a".repeat(101),
      "ok?x=1",
      "ok#frag",
    ]) {
      expect(() => profileUrlFor("tiktok", handle), handle).toThrow(ToolArgsError);
    }
  });

  it("refuses Facebook pages, which take pasted links only", () => {
    expect(() => profileUrlFor("facebook", "nasa")).toThrow(ToolArgsError);
  });

  it("refuses an unsafe handle even when it reaches the vector", () => {
    expect(() =>
      researchArgv(
        "cm.research.page",
        { scan: 50 },
        { kind: "profile", platform: "tiktok", handle: "--cookies" },
      ),
    ).toThrow(ToolArgsError);
  });
});
