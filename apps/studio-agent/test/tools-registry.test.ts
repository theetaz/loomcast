import { RUNNABLE_TOOLS } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import {
  CM_OUTPUT_FLAGS,
  type CmTarget,
  cmArgv,
  TOOL_COMMANDS,
  ToolArgsError,
} from "../src/tools/registry";

const URL_ = "https://www.instagram.com/reel/DAbc123/";
const url: CmTarget = { kind: "url", url: URL_ };
const OUT = [...CM_OUTPUT_FLAGS];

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

describe("cm analyze --intel", () => {
  it("passes --intel unless the run asks for none, only to a cm that has it", () => {
    const has = { intel: true };
    expect(cmArgv("cm.analyze", {}, url, has)).toEqual(["analyze", "--intel", ...OUT, "--", URL_]);
    expect(cmArgv("cm.analyze", { noIntel: false, noStems: true }, url, has)).toEqual([
      "analyze",
      "--no-stems",
      "--intel",
      ...OUT,
      "--",
      URL_,
    ]);
    expect(cmArgv("cm.analyze", { noIntel: true }, url, has)).toEqual([
      "analyze",
      ...OUT,
      "--",
      URL_,
    ]);
    // An older cm would refuse the flag.
    expect(cmArgv("cm.analyze", { noIntel: false }, url)).toEqual(["analyze", ...OUT, "--", URL_]);
    expect(cmArgv("cm.analyze", {}, url, { intel: false })).toEqual([
      "analyze",
      ...OUT,
      "--",
      URL_,
    ]);
    // Other tools never get it.
    expect(cmArgv("cm.decode", {}, url, has)).toEqual(["decode", ...OUT, "--", URL_]);
  });
});

describe("cm argument vectors", () => {
  it("builds exact vectors for the documented examples", () => {
    expect(cmArgv("cm.download", {}, url)).toEqual(["download", ...OUT, "--", URL_]);
    expect(cmArgv("cm.download", { infoOnly: true, force: true }, url)).toEqual([
      "download",
      "--info-only",
      "--force",
      ...OUT,
      "--",
      URL_,
    ]);
    expect(
      cmArgv(
        "cm.decode",
        { force: true, interval: 0.5, maxFrames: 24 },
        { kind: "file", path: "/w/s/clip.mp4" },
      ),
    ).toEqual([
      "decode",
      "--force",
      "--interval=0.5",
      "--max-frames=24",
      ...OUT,
      "--",
      "/w/s/clip.mp4",
    ]);
    expect(
      cmArgv("cm.analyze", { lang: "zh", force: true, noOcr: true, noStems: true }, url),
    ).toEqual([
      "analyze",
      "--lang=zh",
      "--force",
      "--no-ocr",
      "--no-stems",
      "--json",
      "--progress",
      "ndjson",
      "--",
      URL_,
    ]);
  });

  it("maps every combination of download arguments", () => {
    for (const args of combinations({ infoOnly: [false, true], force: [false, true] })) {
      const expected = [
        "download",
        ...(args.infoOnly === true ? ["--info-only"] : []),
        ...(args.force === true ? ["--force"] : []),
        ...OUT,
        "--",
        URL_,
      ];
      expect(cmArgv("cm.download", args, url), JSON.stringify(args)).toEqual(expected);
    }
  });

  it("maps every combination of decode arguments", () => {
    const fields = { force: [false, true], interval: [0.2, 1, 2.5, 10], maxFrames: [1, 24, 200] };
    for (const args of combinations(fields)) {
      const expected = [
        "decode",
        ...(args.force === true ? ["--force"] : []),
        ...(args.interval === undefined ? [] : [`--interval=${args.interval}`]),
        ...(args.maxFrames === undefined ? [] : [`--max-frames=${args.maxFrames}`]),
        ...OUT,
        "--",
        URL_,
      ];
      expect(cmArgv("cm.decode", args, url), JSON.stringify(args)).toEqual(expected);
    }
  });

  it("maps every combination of analyse arguments", () => {
    const fields = {
      lang: ["en", "zh"],
      force: [false, true],
      noOcr: [false, true],
      noStems: [false, true],
    };
    for (const args of combinations(fields)) {
      const expected = [
        "analyze",
        ...(args.lang === undefined ? [] : [`--lang=${args.lang}`]),
        ...(args.force === true ? ["--force"] : []),
        ...(args.noOcr === true ? ["--no-ocr"] : []),
        ...(args.noStems === true ? ["--no-stems"] : []),
        ...OUT,
        "--",
        URL_,
      ];
      expect(cmArgv("cm.analyze", args, url), JSON.stringify(args)).toEqual(expected);
    }
  });

  it("puts the target after -- and leaves it out for no target", () => {
    expect(cmArgv("cm.download", undefined, { kind: "file", path: "-rf" })).toEqual([
      "download",
      ...OUT,
      "--",
      "-rf",
    ]);
    expect(cmArgv("cm.analyze", {}, { kind: "none" })).toEqual(["analyze", ...OUT]);
  });

  it("refuses arguments that could add a flag or a value", () => {
    const bad: [(typeof RUNNABLE_TOOLS)[number], unknown][] = [
      ["cm.download", { deep: true }],
      ["cm.download", { cookies: "chrome" }],
      ["cm.download", { infoOnly: "--deep" }],
      ["cm.download", { force: 1 }],
      ["cm.decode", { interval: "1 --deep" }],
      ["cm.decode", { interval: 0.1 }],
      ["cm.decode", { interval: Number.NaN }],
      ["cm.decode", { maxFrames: 2.5 }],
      ["cm.decode", { maxFrames: 201 }],
      ["cm.analyze", { lang: "--deep" }],
      ["cm.analyze", { lang: "en --cookies chrome" }],
      ["cm.analyze", { model: "x" }],
      ["cm.analyze", ["--deep"]],
      ["cm.analyze", "--deep"],
    ];
    for (const [tool, args] of bad) {
      expect(() => cmArgv(tool, args, url), JSON.stringify(args)).toThrow(ToolArgsError);
    }
  });

  it("never passes --deep or --cookies, whatever the arguments", () => {
    for (const tool of RUNNABLE_TOOLS) {
      const all = {
        "cm.download": { infoOnly: true, force: true },
        "cm.decode": { force: true, interval: 3, maxFrames: 9 },
        "cm.analyze": { lang: "en", force: true, noOcr: true, noStems: true },
      }[tool];
      const argv = cmArgv(tool, all, url);
      const options = argv.slice(0, argv.indexOf("--"));
      expect(options.some((arg) => arg.startsWith("--deep") || arg.startsWith("--cookies"))).toBe(
        false,
      );
      expect(options[0]).toBe(TOOL_COMMANDS[tool].command[0]);
    }
  });
});
