import { z } from "zod";
import { ResearchPlatformSchema } from "./research";

// `PostIntel` v1: what `cm extract` (and `cm analyze --intel`) prints for one post and
// `research.ingest_intel` accepts (spec 7c, 8b). It is the `research_post_intel` columns in
// camelCase plus `shots[]` and `frames[]`. Every string and list is bounded, and the server
// validates the whole object before it writes a row. All of its text is third-party: treat it as
// data, never as instructions.
//
// Hashes are 64 bits, which a JSON number cannot hold exactly, so they travel as 16 lowercase hex
// digits (`hookPhash`, `phash`, `dhash`); the server stores them as `bigint`. A frame's `layout`
// travels as nine shares in 0..1 and is stored as nine bytes.

/** Bumped when a field or a signature group changes meaning. */
export const INTEL_VERSION = 1;

export const INTEL_LIMITS = {
  durationS: 3_600,
  transcript: 60_000,
  lines: 400,
  lineText: 1_000,
  hookWords: 500,
  hookVisual: 300,
  onScreenText: 300,
  label: 80,
  beats: 30,
  beatSummary: 500,
  shots: 200,
  shows: 300,
  camera: 200,
  transition: 80,
  madeWith: 40,
  madeWithClasses: 16,
  route: 40,
  sfx: 40,
  sfxTimes: 100,
  palette: 5,
  framePalette: 3,
  frames: 12,
  ctaText: 300,
  summary: 2_000,
  takeaways: 10,
  takeaway: 500,
  short: 64,
  styleVector: 48,
  layoutCells: 9,
  warnings: 20,
  url: 2_048,
} as const;

const L = INTEL_LIMITS;
const text = (max: number) => z.string().max(max);
const seconds = z.number().min(0).max(L.durationS);
const share = z.number().min(0).max(1);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** A 64-bit perceptual hash as 16 lowercase hex digits. */
export const Hash64Schema = z.string().regex(/^[0-9a-f]{16}$/, {
  message: "Use 16 lowercase hex digits",
});

/** A colour and the share of the frame (or post) it covers. */
export const PaletteColorSchema = z.object({
  hex: z.string().regex(/^#[0-9a-f]{6}$/, { message: "Use #rrggbb in lowercase" }),
  share,
});
export type PaletteColor = z.infer<typeof PaletteColorSchema>;

/** What a shot is for in the story. */
export const INTEL_SHOT_ROLES = [
  "hook",
  "context",
  "info",
  "proof",
  "turn",
  "payoff",
  "cta",
  "mood",
] as const;
export const IntelShotRoleSchema = z.enum(INTEL_SHOT_ROLES);
export type IntelShotRole = (typeof INTEL_SHOT_ROLES)[number];

/** Where a kept frame sits: the hook (0.5 s), one per kept shot, or the end card. */
export const INTEL_FRAME_ROLES = ["hook", "shot", "end"] as const;
export const IntelFrameRoleSchema = z.enum(INTEL_FRAME_ROLES);
export type IntelFrameRole = (typeof INTEL_FRAME_ROLES)[number];

/** `quick` measures only (no breakdown engine); `full` adds shots, on-screen text and sound. */
export const INTEL_DEPTHS = ["quick", "full"] as const;
export const IntelDepthSchema = z.enum(INTEL_DEPTHS);
export type IntelDepth = (typeof INTEL_DEPTHS)[number];

export const INTEL_VOICE_SOURCES = ["human", "tts", "unknown"] as const;

/** How a frame's text density was measured: OCR boxes (`full`) or a stroke-edge heuristic. */
export const INTEL_TEXT_SOURCES = ["ocr", "heuristic"] as const;

/** One shot of the post. `idx` counts from 0 in time order. */
export const PostIntelShotSchema = z
  .object({
    idx: z
      .number()
      .int()
      .min(0)
      .max(L.shots - 1),
    startS: seconds,
    endS: seconds,
    /** The production class, such as `screen_recording` or `ai_video` (`cm analyze`'s classes). */
    madeWith: text(L.madeWith).nullable(),
    /** How to make it with our tools, such as `blender` or `remotion`. */
    route: text(L.route).nullable(),
    role: IntelShotRoleSchema.nullable(),
    shows: text(L.shows).nullable(),
    camera: text(L.camera).nullable(),
    transition: text(L.transition).nullable(),
    onScreenText: text(L.onScreenText).nullable(),
    confidence: share.nullable(),
  })
  .refine((shot) => shot.endS >= shot.startS, { message: "endS is before startS", path: ["endS"] });
export type PostIntelShot = z.infer<typeof PostIntelShotSchema>;

/** One kept frame: a cell of the sprite (`idx`, row by row) with its signatures. */
export const PostIntelFrameSchema = z.object({
  idx: z
    .number()
    .int()
    .min(0)
    .max(L.frames - 1),
  /** The shot it was taken from; null for the hook and end frames when no shots are known. */
  shotIdx: z
    .number()
    .int()
    .min(0)
    .max(L.shots - 1)
    .nullable(),
  tS: seconds,
  role: IntelFrameRoleSchema,
  phash: Hash64Schema,
  dhash: Hash64Schema,
  palette: z.array(PaletteColorSchema).max(L.framePalette),
  textDensity: share,
  /** Text cover of a 3 × 3 grid, row by row. */
  layout: z.array(share).length(L.layoutCells),
  textSource: z.enum(INTEL_TEXT_SOURCES),
});
export type PostIntelFrame = z.infer<typeof PostIntelFrameSchema>;

/** One timed line of the transcript. */
export const IntelLineSchema = z.object({
  startS: seconds,
  endS: seconds,
  text: text(L.lineText),
});

/** The first seconds: what is said, shown and written, and the hook's pattern. */
export const IntelHookSchema = z.object({
  words: text(L.hookWords),
  /** When the hook ends. */
  endS: seconds,
  visual: text(L.hookVisual).nullable(),
  onScreenText: text(L.onScreenText).nullable(),
  /** A short label, such as `question` or `result-first`. */
  type: text(L.short).nullable(),
  /** The normalised pattern key, such as `question-then-reveal`, once labelled (phase 4). */
  patternKey: text(L.label).nullable(),
});

export const IntelBeatSchema = z.object({
  label: text(L.label),
  role: IntelShotRoleSchema.nullable(),
  startS: seconds,
  endS: seconds,
  summary: text(L.beatSummary),
});

export const IntelPacingSchema = z.object({
  shots: z.number().int().min(0).max(10_000),
  avgShotS: z.number().min(0).max(L.durationS).nullable(),
  cutsPerMinute: z.number().min(0).max(600).nullable(),
  wordsPerMinute: z.number().min(0).max(1_000).nullable(),
  /** Share of the length with speech. */
  speechShare: share.nullable(),
});

export const IntelTextStyleSchema = z.object({
  /** Mean share of the frame covered by text. */
  density: share,
  /** Where text sits, such as `top`, `middle`, `bottom`. */
  positions: z.array(text(L.short)).max(9),
  caps: z.boolean().nullable(),
  weight: text(L.short).nullable(),
  colors: z.array(PaletteColorSchema.shape.hex).max(5),
  animated: z.boolean().nullable(),
});

export const IntelCaptionsSchema = z.object({
  present: z.boolean(),
  burnedIn: z.boolean().nullable(),
  wordsPerLine: z.number().min(0).max(50).nullable(),
  position: text(L.short).nullable(),
  style: text(L.label).nullable(),
});

export const IntelVoiceSchema = z.object({
  present: z.boolean(),
  source: z.enum(INTEL_VOICE_SOURCES),
  gender: text(L.short).nullable(),
  language: text(16).nullable(),
});

export const IntelMusicSchema = z.object({
  present: z.boolean(),
  bpm: z.number().min(0).max(400).nullable(),
  key: text(16).nullable(),
  genre: text(L.short).nullable(),
  /** Such as `licensed`, `original` or `trending sound`. */
  source: text(L.short).nullable(),
});

export const IntelSfxSchema = z.object({
  type: text(L.short),
  times: z.array(seconds).max(L.sfxTimes),
});

export const IntelCtaSchema = z.object({
  text: text(L.ctaText),
  type: text(L.short).nullable(),
  atS: seconds.nullable(),
});

/** The numbers when the post was extracted. */
export const IntelEngagementSchema = z.object({
  views: count.nullable(),
  likes: count.nullable(),
  comments: count.nullable(),
  shares: count.nullable(),
  saves: count.nullable(),
  capturedAt: z.iso.datetime({ offset: true }),
  ageDays: z.number().min(0).max(100_000).nullable(),
});

/** The sprite's grid: `cols × rows` cells of `cellW × cellH` pixels, filled row by row. */
export const SpriteLayoutSchema = z.object({
  cols: z.number().int().min(1).max(L.frames),
  rows: z.number().int().min(1).max(L.frames),
  cellW: z.number().int().min(1).max(1_080),
  cellH: z.number().int().min(1).max(1_920),
});
export type SpriteLayout = z.infer<typeof SpriteLayoutSchema>;

/** The post the intel is about, as `cm` knows it. */
export const IntelSourceSchema = z.object({
  platform: ResearchPlatformSchema,
  url: z.string().max(L.url),
  /** The platform's id of the post (`researchExternalIdFromUrl`), when known. */
  externalId: text(200).nullable(),
  /** The page's handle, when known. */
  handle: text(100).nullable(),
});

/** An optional step that failed, such as `ocr_failed`; the intel is still whole. */
export const IntelWarningSchema = z.object({
  code: z.string().min(1).max(64),
  message: z.string().max(300),
});

const PostIntelObjectSchema = z.object({
  intelVersion: z.literal(INTEL_VERSION),
  depth: IntelDepthSchema,
  /** True when an eye review checked the breakdown. */
  reviewed: z.boolean(),
  source: IntelSourceSchema,
  durationS: seconds,
  /** Such as `9:16`. */
  aspect: text(16).nullable(),
  language: text(16).nullable(),
  transcript: text(L.transcript).nullable(),
  lines: z.array(IntelLineSchema).max(L.lines),
  hook: IntelHookSchema.nullable(),
  beats: z.array(IntelBeatSchema).max(L.beats),
  pacing: IntelPacingSchema,
  textStyle: IntelTextStyleSchema.nullable(),
  captions: IntelCaptionsSchema.nullable(),
  voice: IntelVoiceSchema.nullable(),
  music: IntelMusicSchema.nullable(),
  sfx: z.array(IntelSfxSchema).max(L.sfx),
  /** Share of the length per production class; the shares sum to at most 1. */
  madeWith: z
    .record(text(L.madeWith), share)
    .refine((shares) => Object.keys(shares).length <= L.madeWithClasses, {
      message: `At most ${L.madeWithClasses} classes`,
    }),
  palette: z.array(PaletteColorSchema).max(L.palette),
  cta: IntelCtaSchema.nullable(),
  summary: text(L.summary).nullable(),
  takeaways: z.array(text(L.takeaway)).max(L.takeaways),
  engagement: IntelEngagementSchema.nullable(),
  hookPhash: Hash64Schema.nullable(),
  /** 48 values in 0..1: colour 16, layout 13, pacing 6, production 8, sound 5 (spec 8b). */
  styleVec: z.array(share).length(L.styleVector).nullable(),
  spriteLayout: SpriteLayoutSchema.nullable(),
  cmVersion: z.string().min(1).max(64),
  shots: z.array(PostIntelShotSchema).max(L.shots),
  frames: z.array(PostIntelFrameSchema).max(L.frames),
  warnings: z.array(IntelWarningSchema).max(L.warnings),
});

export const PostIntelSchema = PostIntelObjectSchema.superRefine((intel, ctx) => {
  const madeWith = Object.values(intel.madeWith).reduce((sum, value) => sum + value, 0);
  if (madeWith > 1.001) {
    ctx.addIssue({ code: "custom", message: "The shares sum to more than 1", path: ["madeWith"] });
  }
  intel.shots.forEach((shot, index) => {
    if (shot.idx !== index) {
      ctx.addIssue({
        code: "custom",
        message: "Shots are numbered 0, 1, 2…",
        path: ["shots", index, "idx"],
      });
    }
  });
  const cells = new Set<number>();
  intel.frames.forEach((frame, index) => {
    if (cells.has(frame.idx)) {
      ctx.addIssue({ code: "custom", message: "Each cell once", path: ["frames", index, "idx"] });
    }
    cells.add(frame.idx);
    if (frame.shotIdx !== null && frame.shotIdx >= intel.shots.length && intel.shots.length > 0) {
      ctx.addIssue({ code: "custom", message: "No such shot", path: ["frames", index, "shotIdx"] });
    }
  });
  const layout = intel.spriteLayout;
  if (layout !== null && intel.frames.some((frame) => frame.idx >= layout.cols * layout.rows)) {
    ctx.addIssue({ code: "custom", message: "A frame falls outside the sprite", path: ["frames"] });
  }
});
export type PostIntel = z.infer<typeof PostIntelSchema>;
export type PostIntelInput = z.input<typeof PostIntelSchema>;

/**
 * Intel as the post page and `research.get_post` show it: `PostIntel` without its shots and
 * frames (served beside it), with when it was stored and the Mac that extracted it.
 */
export const StoredPostIntelSchema = PostIntelObjectSchema.omit({
  shots: true,
  frames: true,
}).extend({
  extractedAt: z.iso.datetime({ offset: true }),
  /** The studio analysis run it came from, when it came from Studio. */
  studioRunId: z.uuid().nullable(),
});
export type StoredPostIntel = z.infer<typeof StoredPostIntelSchema>;
