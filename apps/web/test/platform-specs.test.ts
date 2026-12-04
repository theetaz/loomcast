import { PLATFORMS } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { captionPreview } from "@/features/player/PlatformOverlay";
import { choiceLabel } from "@/features/player/PreviewSwitcher";
import {
  PREVIEW_IDS,
  SPECS,
  safeAreaSentence,
  safeOutline,
  safeRect,
  specForPlatform,
  tightest,
} from "@/features/player/platform-specs";

// The table of the spec (section 6b), number for number.
const TABLE = {
  instagram: {
    label: "Instagram Reels",
    publishes: "instagram",
    safe: [269, 672, 65, 65],
    chrome: [108, 320, 60, 120],
    nav: 150,
    crops: [
      { label: "Feed 4:5", top: 285, bottom: 1635 },
      { label: "Grid 3:4", top: 240, bottom: 1680 },
    ],
    standing: "official",
    rect: [950, 979],
  },
  facebook: {
    label: "Facebook Reels",
    publishes: "facebook",
    safe: [269, 672, 65, 65],
    chrome: [100, 300, 60, 120],
    nav: 150,
    crops: [],
    standing: "official",
    rect: [950, 979],
  },
  threads: {
    label: "Threads",
    publishes: "threads",
    safe: [269, 672, 65, 65],
    chrome: [100, 300, 60, 120],
    nav: 0,
    crops: [],
    standing: "estimate",
    rect: [950, 979],
  },
  x: {
    label: "X",
    publishes: "x",
    safe: [80, 450, 80, 140],
    chrome: [60, 400, 60, 140],
    nav: 0,
    crops: [],
    standing: "estimate",
    rect: [860, 1390],
  },
  tiktok: {
    label: "TikTok",
    publishes: null,
    safe: [240, 660, 120, 120],
    notch: { belowY: 840, right: 300 },
    chrome: [130, 320, 44, 140],
    nav: 150,
    crops: [],
    standing: "ad-spec",
    rect: [840, 1020],
  },
  youtube: {
    label: "YouTube Shorts",
    publishes: null,
    safe: [288, 672, 48, 192],
    chrome: [180, 380, 60, 150],
    nav: 140,
    crops: [],
    standing: "ad-spec",
    rect: [840, 960],
  },
  all: {
    label: "All platforms",
    publishes: null,
    safe: [288, 672, 120, 192],
    notch: { belowY: 840, right: 300 },
    chrome: null,
    nav: 0,
    crops: [],
    standing: "derived",
    rect: [768, 960],
  },
} as const;

const insets = ([top, bottom, left, right]: readonly number[]) => ({ top, bottom, left, right });

describe("platform specs", () => {
  it("pins the table, number for number", () => {
    expect([...PREVIEW_IDS].sort()).toEqual(Object.keys(TABLE).sort());
    for (const [id, row] of Object.entries(TABLE)) {
      const spec = SPECS[id as keyof typeof TABLE];
      expect(spec.id).toBe(id);
      expect(spec.label).toBe(row.label);
      expect(spec.publishes).toBe(row.publishes);
      expect(spec.safe).toEqual(insets(row.safe));
      expect(spec.safeNotch).toEqual("notch" in row ? row.notch : undefined);
      expect(spec.chrome).toEqual(row.chrome ? insets(row.chrome) : null);
      expect(spec.nav).toBe(row.nav);
      expect(spec.crops).toEqual(row.crops);
      expect(spec.standing).toBe(row.standing);
      const rect = safeRect(spec);
      expect([rect.width, rect.height]).toEqual(row.rect);
      expect(spec.note.length).toBeGreaterThan(0);
    }
  });

  it("gives every safe box a positive size", () => {
    for (const id of PREVIEW_IDS) {
      const rect = safeRect(SPECS[id]);
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.height).toBeGreaterThan(0);
    }
  });

  it("makes All platforms the tightest margin of each side", () => {
    const apps = PREVIEW_IDS.filter((id) => id !== "all").map((id) => SPECS[id]);
    expect(tightest(apps)).toEqual({ safe: SPECS.all.safe, safeNotch: SPECS.all.safeNotch });
    for (const side of ["top", "bottom", "left", "right"] as const) {
      expect(SPECS.all.safe[side]).toBe(Math.max(...apps.map((spec) => spec.safe[side])));
    }
  });

  it("has a spec for every platform Loomcast publishes to", () => {
    for (const platform of PLATFORMS) {
      expect(specForPlatform(platform)?.publishes).toBe(platform);
    }
  });

  it("outlines the notch of TikTok's buttons", () => {
    expect(safeOutline(SPECS.tiktok)).toEqual([
      [120, 240],
      [960, 240],
      [960, 840],
      [780, 840],
      [780, 1260],
      [120, 1260],
    ]);
    expect(safeOutline(SPECS.instagram)).toHaveLength(4);
  });

  it("says where to keep text in words", () => {
    expect(safeAreaSentence(SPECS.instagram)).toBe(
      "Keep text inside the dashed box: 269 px from the top, 672 from the bottom, 65 from each side.",
    );
    expect(safeAreaSentence(SPECS.x)).toBe(
      "Keep text inside the dashed box: 80 px from the top, 450 from the bottom, 80 from the left and 140 from the right.",
    );
    expect(safeAreaSentence(SPECS.tiktok)).toMatch(/Below 840 px, keep 300 from the right\.$/);
  });

  it("labels the options", () => {
    expect(choiceLabel("clean")).toBe("Clean");
    expect(choiceLabel("all")).toBe("All platforms");
    expect(choiceLabel("instagram", ["instagram"])).toBe("Instagram Reels · scheduled");
    expect(choiceLabel("facebook", ["instagram"])).toBe("Facebook Reels");
    expect(choiceLabel("tiktok")).toBe("TikTok · preview only");
    expect(choiceLabel("youtube")).toBe("YouTube Shorts · preview only");
  });

  it("cuts a long caption to two lines ending in more", () => {
    expect(captionPreview("Short one")).toBe("Short one");
    const long = captionPreview(
      "Why does toast land butter-side down? It is not bad luck, it is the height of the table and the turn it makes.",
    );
    expect(long.endsWith("… more")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(86);
  });
});
