import type { Platform } from "@loomcast/contracts";

/**
 * Where each app draws its interface over a vertical video, and where text must stay to be clear
 * of it. All numbers are pixels on a 1080×1920 frame. `safe` is where text and logos must stay;
 * `chrome` is where the app's own interface usually sits and is what the Interface layer draws.
 *
 * The `safe` figures come from ad specs, so they are on the careful side for ordinary posts; the
 * `chrome` figures are community measurements of the organic apps and vary between app versions.
 * Correct them here, with their `note`; the drawing reads nothing else.
 */

export const FRAME_WIDTH = 1080;
export const FRAME_HEIGHT = 1920;

/** The previews with a spec, in the switcher's order after Clean. */
export const PREVIEW_IDS = [
  "all",
  "instagram",
  "facebook",
  "threads",
  "x",
  "tiktok",
  "youtube",
] as const;
export type PreviewId = (typeof PREVIEW_IDS)[number];
/** What the stage shows: the bare video (`clean`) or a preview. */
export type PreviewChoice = "clean" | PreviewId;

export interface Insets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** A line across the frame where a feed or grid crops the video: `top` and `bottom` are y. */
export interface CropLines {
  label: string;
  top: number;
  bottom: number;
}

export type Standing = "official" | "ad-spec" | "estimate" | "derived";

export interface PlatformSpec {
  id: PreviewId;
  label: string;
  /** The Loomcast platform that publishes there; null for preview-only apps and `all`. */
  publishes: Platform | null;
  safe: Insets;
  /** A wider right margin from `belowY` down (TikTok's buttons). */
  safeNotch?: { belowY: number; right: number };
  /** Where the interface sits; null when the preview has none (`all`). */
  chrome: Insets | null;
  /** The bottom navigation bar's height; 0 when the viewer has none. */
  nav: number;
  crops: readonly CropLines[];
  standing: Standing;
  /** Where the figures come from. */
  note: string;
}

const META_SAFE: Insets = { top: 269, bottom: 672, left: 65, right: 65 };

const PLATFORM_SPECS: readonly PlatformSpec[] = [
  {
    id: "instagram",
    label: "Instagram Reels",
    publishes: "instagram",
    safe: META_SAFE,
    chrome: { top: 108, bottom: 320, left: 60, right: 120 },
    nav: 150,
    crops: [
      { label: "Feed 4:5", top: 285, bottom: 1635 },
      { label: "Grid 3:4", top: 240, bottom: 1680 },
    ],
    standing: "official",
    note: "Meta's rule for Reels: keep 14% clear at the top, 35% at the bottom and 6% at each side.",
  },
  {
    id: "facebook",
    label: "Facebook Reels",
    publishes: "facebook",
    safe: META_SAFE,
    chrome: { top: 100, bottom: 300, left: 60, right: 120 },
    nav: 150,
    crops: [],
    standing: "official",
    note: "Meta's rule for Reels, the same as Instagram's.",
  },
  {
    id: "threads",
    label: "Threads",
    publishes: "threads",
    safe: META_SAFE,
    chrome: { top: 100, bottom: 300, left: 60, right: 120 },
    nav: 0,
    crops: [],
    standing: "estimate",
    note: "Threads publishes no safe zone; Meta's rule for Reels is assumed.",
  },
  {
    id: "x",
    label: "X",
    publishes: "x",
    safe: { top: 80, bottom: 450, left: 80, right: 140 },
    chrome: { top: 60, bottom: 400, left: 60, right: 140 },
    nav: 0,
    crops: [],
    standing: "estimate",
    note: "X shows its viewer's safe zone only as a picture; these are third-party figures, which disagree.",
  },
  {
    id: "tiktok",
    label: "TikTok",
    publishes: null,
    safe: { top: 240, bottom: 660, left: 120, right: 120 },
    safeNotch: { belowY: 840, right: 300 },
    chrome: { top: 130, bottom: 320, left: 44, right: 140 },
    nav: 150,
    crops: [],
    standing: "ad-spec",
    note: "TikTok's In-Feed ad template.",
  },
  {
    id: "youtube",
    label: "YouTube Shorts",
    publishes: null,
    safe: { top: 288, bottom: 672, left: 48, right: 192 },
    chrome: { top: 180, bottom: 380, left: 60, right: 150 },
    nav: 140,
    crops: [],
    standing: "ad-spec",
    note: "Google's vertical-video ad guide; Shorts has no figure of its own.",
  },
];

/** The tightest margin of each side over every app, so one box fits all of them. */
export function tightest(specs: readonly PlatformSpec[]): Pick<PlatformSpec, "safe" | "safeNotch"> {
  const safe: Insets = {
    top: Math.max(...specs.map((spec) => spec.safe.top)),
    bottom: Math.max(...specs.map((spec) => spec.safe.bottom)),
    left: Math.max(...specs.map((spec) => spec.safe.left)),
    right: Math.max(...specs.map((spec) => spec.safe.right)),
  };
  const notches = specs.flatMap((spec) => (spec.safeNotch ? [spec.safeNotch] : []));
  if (notches.length === 0) return { safe };
  return {
    safe,
    safeNotch: {
      belowY: Math.min(...notches.map((notch) => notch.belowY)),
      right: Math.max(...notches.map((notch) => notch.right)),
    },
  };
}

const ALL_PLATFORMS: PlatformSpec = {
  id: "all",
  label: "All platforms",
  publishes: null,
  ...tightest(PLATFORM_SPECS),
  chrome: null,
  nav: 0,
  crops: [],
  standing: "derived",
  note: "The tightest margin of each side over every app above.",
};

/** Every preview, keyed by id. */
export const SPECS: Readonly<Record<PreviewId, PlatformSpec>> = Object.fromEntries(
  [ALL_PLATFORMS, ...PLATFORM_SPECS].map((spec) => [spec.id, spec]),
) as Record<PreviewId, PlatformSpec>;

/** The preview for a platform Loomcast publishes to. */
export function specForPlatform(platform: Platform): PlatformSpec | undefined {
  return PLATFORM_SPECS.find((spec) => spec.publishes === platform);
}

/** The box text must stay in, as x, y, width and height on the 1080×1920 frame. */
export function safeRect(spec: Pick<PlatformSpec, "safe">) {
  const { top, bottom, left, right } = spec.safe;
  return {
    x: left,
    y: top,
    width: FRAME_WIDTH - left - right,
    height: FRAME_HEIGHT - top - bottom,
  };
}

/** The outline of the safe box, following the notch where there is one, as SVG points. */
export function safeOutline(spec: Pick<PlatformSpec, "safe" | "safeNotch">): [number, number][] {
  const { x, y, width, height } = safeRect(spec);
  const right = x + width;
  const bottom = y + height;
  const notch = spec.safeNotch;
  if (!notch || notch.belowY >= bottom) {
    return [
      [x, y],
      [right, y],
      [right, bottom],
      [x, bottom],
    ];
  }
  const inner = FRAME_WIDTH - notch.right;
  return [
    [x, y],
    [right, y],
    [right, notch.belowY],
    [inner, notch.belowY],
    [inner, bottom],
    [x, bottom],
  ];
}

export const STANDING_LABELS: Record<Standing, string> = {
  official: "Official",
  "ad-spec": "From the ad spec",
  estimate: "Estimate",
  derived: "Tightest of all",
};

/** The line under the player: where to keep text, in pixels of a 1080×1920 export. */
export function safeAreaSentence(spec: Pick<PlatformSpec, "safe" | "safeNotch">): string {
  const { top, bottom, left, right } = spec.safe;
  const sides =
    left === right ? `${left} from each side` : `${left} from the left and ${right} from the right`;
  const notch = spec.safeNotch
    ? ` Below ${spec.safeNotch.belowY} px, keep ${spec.safeNotch.right} from the right.`
    : "";
  return `Keep text inside the dashed box: ${top} px from the top, ${bottom} from the bottom, ${sides}.${notch}`;
}
