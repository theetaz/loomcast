import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PostIntelSchema } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import {
  hash64,
  IntelError,
  intelFromCm,
  intelSource,
  platformOfUrl,
} from "../src/research/intel-from-cm";
import { webpSize } from "../src/research/webp";

// Content Machine's golden intel (`cm:internal/extract/testdata/{intel.v1,intel.quick.v1,
// extract.v1}.json`, copied into `test/fixtures/`) mapped onto the contract.

const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", name), "utf8"));
const URL_ = "https://www.tiktok.com/@blendmaker/video/7301234567890";
const source = intelSource(URL_, { platform: "tiktok", id: "7301234567890", handle: "blendmaker" });

describe("intelFromCm", () => {
  it("maps the golden full intel onto PostIntel v1", () => {
    const intel = intelFromCm(fixture("intel.v1.json"), {
      source,
      warnings: [{ code: "stems_failed", message: "stems failed" }],
      cmVersion: "0.20.0",
    });
    expect(PostIntelSchema.safeParse(intel).success).toBe(true);
    expect(intel.depth).toBe("full");
    expect(intel.source).toEqual({
      platform: "tiktok",
      url: URL_,
      externalId: "7301234567890",
      handle: "blendmaker",
    });
    expect(intel.hookPhash).toMatch(/^[0-9a-f]{16}$/);
    expect(intel.frames.every((frame) => /^[0-9a-f]{16}$/.test(frame.phash))).toBe(true);
    expect(intel.madeWith).toEqual({ live_action: 1 });
    expect(intel.textStyle).toMatchObject({ caps: false, weight: "0.235" });
    expect(intel.textStyle).not.toHaveProperty("source");
    expect(intel.shots.map((shot) => shot.idx)).toEqual(intel.shots.map((_, index) => index));
    expect(intel.shots.length).toBeGreaterThan(0);
    expect(intel.warnings).toEqual([{ code: "stems_failed", message: "stems failed" }]);
    expect(intel.cmVersion).toBe("v0.20.0");
  });

  it("maps the golden quick intel, whose empty fields become null", () => {
    const intel = intelFromCm(fixture("intel.quick.v1.json"), { source, cmVersion: "0.20.0" });
    expect(PostIntelSchema.safeParse(intel).success).toBe(true);
    expect(intel.depth).toBe("quick");
    expect(intel.madeWith).toEqual({});
    expect(intel.summary).toBeNull();
    expect(intel.captions).toBeNull();
    expect(intel.music).toBeNull();
    expect(intel.textStyle).toMatchObject({ caps: null, weight: null, colors: [] });
    expect(intel.shots).toEqual([]);
    expect(intel.frames.length).toBeGreaterThan(0);
  });

  it("reads the intel inside cm extract's printed wrapper", () => {
    const wrapper = fixture("extract.v1.json");
    const intel = intelFromCm(wrapper.intel, {
      source: intelSource(URL_, wrapper.item as Record<string, unknown>),
      cmVersion: "0.20.0",
    });
    expect(PostIntelSchema.safeParse(intel).success).toBe(true);
    expect(intel.source.handle).toBe("blendmaker");
  });

  it("clips long third-party text and keeps numbers in range", () => {
    const raw = fixture("intel.v1.json");
    raw.transcript = "word ".repeat(20_000);
    raw.summary = "s".repeat(5_000);
    raw.durationS = 99_999;
    raw.madeWith = [
      { label: "ai_video", share: 0.8 },
      { label: "screen_recording", share: 0.7 },
    ];
    (raw.hook as Record<string, unknown>).words = "h".repeat(900);
    const intel = intelFromCm(raw, { source, cmVersion: "0.20.0" });
    expect(PostIntelSchema.safeParse(intel).success).toBe(true);
    expect(intel.transcript?.length).toBe(60_000);
    expect(intel.summary?.length).toBe(2_000);
    expect(intel.durationS).toBe(3_600);
    expect(Object.values(intel.madeWith).reduce((sum, s) => sum + s, 0)).toBeLessThanOrEqual(1);
  });

  it("refuses intel of another version or without a depth", () => {
    expect(() =>
      intelFromCm({ ...fixture("intel.v1.json"), intelVersion: 2 }, { source, cmVersion: "x" }),
    ).toThrow(IntelError);
    expect(() =>
      intelFromCm({ ...fixture("intel.v1.json"), depth: "deep" }, { source, cmVersion: "x" }),
    ).toThrow(IntelError);
    expect(() => intelFromCm(null, { source, cmVersion: "x" })).toThrow(IntelError);
  });
});

describe("hash64", () => {
  it("turns cm's signed decimals into 16 hex digits, two's complement", () => {
    expect(hash64("0")).toBe("0000000000000000");
    expect(hash64("1")).toBe("0000000000000001");
    expect(hash64("-1")).toBe("ffffffffffffffff");
    expect(hash64("-9223372036854775808")).toBe("8000000000000000");
    expect(hash64("9223372036854775807")).toBe("7fffffffffffffff");
    expect(hash64("1736164148113840152")).toBe("1818181818181818");
    expect(hash64("00ff00ff00ff00ff")).toBe("00ff00ff00ff00ff");
  });

  it("refuses what is not a 64-bit hash", () => {
    for (const value of ["", "abc", "18446744073709551616", "-9223372036854775809", 12, null]) {
      expect(hash64(value)).toBeNull();
    }
  });
});

describe("intelSource", () => {
  it("falls back to the link's host and id when cm reported none", () => {
    expect(intelSource("https://www.youtube.com/shorts/abcDEF12345", null)).toMatchObject({
      platform: "youtube",
      handle: null,
    });
    expect(platformOfUrl("https://x.com/nasa/status/1")).toBe("x");
    expect(platformOfUrl("https://evil.example/x")).toBeNull();
    expect(() => intelSource("https://evil.example/x", null)).toThrow(IntelError);
  });
});

describe("webpSize", () => {
  it("reads the size of lossy, lossless and extended WebP headers", () => {
    const riff = (chunk: string, body: number[]) =>
      Buffer.from([
        ...Buffer.from("RIFF"),
        0,
        0,
        0,
        0,
        ...Buffer.from("WEBP"),
        ...Buffer.from(chunk),
        ...body,
      ]);
    const vp8x = riff("VP8X", [10, 0, 0, 0, 0, 0, 0, 0, 0x7f, 0x07, 0, 0x71, 0x04, 0]);
    expect(webpSize(vp8x)).toEqual({ width: 1920, height: 1138 });
    const lossy = riff("VP8 ", [0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0x01, 0x3a, 0x02]);
    expect(webpSize(lossy)).toEqual({ width: 320, height: 570 });
    // 320 × 570 as lossless: width - 1 = 319, height - 1 = 569.
    const bits = 319 | (569 << 14);
    const lossless = riff("VP8L", [
      0,
      0,
      0,
      0,
      0x2f,
      bits & 0xff,
      (bits >> 8) & 0xff,
      (bits >> 16) & 0xff,
      (bits >> 24) & 0xff,
      0,
      0,
      0,
      0,
      0,
    ]);
    expect(webpSize(lossless)).toEqual({ width: 320, height: 570 });
    expect(webpSize(Buffer.from("not a webp image at all, no header"))).toBeNull();
  });
});
