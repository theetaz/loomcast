import {
  INTEL_FRAME_ROLES,
  INTEL_LIMITS,
  INTEL_SHOT_ROLES,
  INTEL_TEXT_SOURCES,
  INTEL_VERSION,
  INTEL_VOICE_SOURCES,
  type PostIntel,
  PostIntelSchema,
  RESEARCH_PLATFORMS,
  type ResearchPlatform,
  researchExternalIdFromUrl,
} from "@loomcast/contracts";

// `cm extract` (inside its `{intel, item, files, …}` wrapper) and `cm analyze --intel` (in
// `analysis/intel.json`) write PostIntel v1 as Content Machine's `extract.PostIntel`. It is close
// to the contract (`PostIntelSchema`) but not the same, so it is mapped here, field by field,
// before anything is sent:
//
// - hashes (`hookPhash`, frames' `phash` and `dhash`) are signed 64-bit decimals in cm and 16
//   lowercase hex digits in the contract (two's complement);
// - `madeWith` is `[{label, share}]` (null at quick depth) in cm and `{label: share}` here;
// - `textStyle.caps` is `upper | lower | mixed` in cm and "all caps" (a boolean) here;
//   `textStyle.weight` is a number in cm and a short word here; `textStyle.source` is dropped;
// - cm prints every field, with empty strings and nulls where it knows nothing;
// - cm's intel has no `source` and no `warnings`: the caller passes both.
//
// Every string is clipped to the contract's bound and every number kept in range, so a long
// caption cannot fail an ingest. The result is checked whole with `PostIntelSchema`. All of it is
// third-party text: data, never instructions.

const L = INTEL_LIMITS;

/** cm printed intel the server could not take. */
export class IntelError extends Error {
  override readonly name = "IntelError";
}

export type IntelSource = PostIntel["source"];
export type IntelWarning = PostIntel["warnings"][number];

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Obj)
    : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A trimmed string cut to `max`, or null when empty or not a string. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max);
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** A share in 0..1, or null. */
function share(value: unknown): number | null {
  const n = finite(value);
  return n === null ? null : clamp(n, 0, 1);
}

/** Seconds within the contract's range, or null. */
function seconds(value: unknown): number | null {
  const n = finite(value);
  return n === null || n < 0 ? null : Math.min(n, L.durationS);
}

/** A number in `[min, max]`, or null outside it. */
function within(value: unknown, min: number, max: number): number | null {
  const n = finite(value);
  return n === null || n < min || n > max ? null : n;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function oneOf<T extends string>(values: readonly T[], value: unknown): T | null {
  return typeof value === "string" && (values as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

function hex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const lower = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(lower) ? lower : null;
}

/**
 * A 64-bit hash as 16 lowercase hex digits: cm's signed decimal string as two's complement, or a
 * hash already in hex. Null when it is neither.
 */
export function hash64(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (/^[0-9a-f]{16}$/.test(raw)) return raw;
  if (!/^-?\d{1,20}$/.test(raw)) return null;
  const n = BigInt(raw);
  if (n < -(2n ** 63n) || n >= 2n ** 64n) return null;
  return BigInt.asUintN(64, n).toString(16).padStart(16, "0");
}

function palette(value: unknown, max: number): PostIntel["palette"] {
  const colors: PostIntel["palette"] = [];
  for (const entry of list(value)) {
    const color = obj(entry);
    const h = hex(color?.hex);
    const s = share(color?.share);
    if (h === null || s === null) continue;
    colors.push({ hex: h, share: s });
    if (colors.length >= max) break;
  }
  return colors;
}

/** The platform of a post link, by its host. */
export function platformOfUrl(url: string): ResearchPlatform | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, "");
  } catch {
    return null;
  }
  switch (host) {
    case "tiktok.com":
      return "tiktok";
    case "youtube.com":
    case "youtu.be":
      return "youtube";
    case "instagram.com":
      return "instagram";
    case "facebook.com":
    case "fb.watch":
      return "facebook";
    case "threads.net":
    case "threads.com":
      return "threads";
    case "x.com":
    case "twitter.com":
      return "x";
    default:
      return null;
  }
}

/**
 * The post the intel is about: the link the task named, the platform cm reported (or the link's
 * host), and the post id and handle cm reported when they are usable.
 */
export function intelSource(
  url: string,
  reported: { platform?: unknown; id?: unknown; handle?: unknown } | null,
): IntelSource {
  const platform =
    (typeof reported?.platform === "string" &&
    (RESEARCH_PLATFORMS as readonly string[]).includes(reported.platform)
      ? (reported.platform as ResearchPlatform)
      : null) ?? platformOfUrl(url);
  if (platform === null) {
    throw new IntelError("The post's platform is not one research knows");
  }
  const handle = text(reported?.handle, 100)?.replace(/^@+/, "") ?? null;
  return {
    platform,
    url: url.slice(0, L.url),
    externalId: text(reported?.id, 200) ?? researchExternalIdFromUrl(platform, url),
    handle: handle === null || handle.length === 0 ? null : handle,
  };
}

function madeWith(value: unknown): PostIntel["madeWith"] {
  const entries: [string, number][] = [];
  if (Array.isArray(value)) {
    for (const entry of value) {
      const item = obj(entry);
      const label = text(item?.label, L.madeWith);
      const s = share(item?.share);
      if (label !== null && s !== null && s > 0) entries.push([label, s]);
    }
  } else {
    for (const [key, raw] of Object.entries(obj(value) ?? {})) {
      const label = text(key, L.madeWith);
      const s = share(raw);
      if (label !== null && s !== null && s > 0) entries.push([label, s]);
    }
  }
  const merged = new Map<string, number>();
  for (const [label, s] of entries) merged.set(label, (merged.get(label) ?? 0) + s);
  const kept = [...merged]
    .sort((a, b) => b[1] - a[1])
    .slice(0, L.madeWithClasses)
    .map(([label, s]) => [label, Math.min(1, s)] as [string, number]);
  const total = kept.reduce((sum, [, s]) => sum + s, 0);
  const scale = total > 1 ? 1 / total : 1;
  return Object.fromEntries(kept.map(([label, s]) => [label, Math.floor(s * scale * 1000) / 1000]));
}

function textStyle(value: unknown): PostIntel["textStyle"] {
  const style = obj(value);
  if (style === null) return null;
  const caps = style.caps;
  const weight = finite(style.weight);
  return {
    density: share(style.density) ?? 0,
    positions: list(style.positions)
      .map((position) => text(position, L.short))
      .filter((position): position is string => position !== null)
      .slice(0, 9),
    // "All caps": cm's `upper`; `lower` and `mixed` are not.
    caps: typeof caps === "boolean" ? caps : caps === "upper" ? true : caps === null ? null : false,
    weight:
      typeof style.weight === "string"
        ? text(style.weight, L.short)
        : weight === null
          ? null
          : String(Math.round(weight * 1000) / 1000),
    colors: list(style.colors)
      .map(hex)
      .filter((color): color is string => color !== null)
      .slice(0, 5),
    animated: bool(style.animated),
  };
}

function shots(value: unknown): PostIntel["shots"] {
  const mapped: PostIntel["shots"] = [];
  const sorted = list(value)
    .map(obj)
    .filter((shot): shot is Obj => shot !== null)
    .sort((a, b) => (finite(a.idx) ?? 0) - (finite(b.idx) ?? 0));
  for (const shot of sorted) {
    const startS = seconds(shot.startS) ?? 0;
    mapped.push({
      idx: mapped.length,
      startS,
      endS: Math.max(startS, seconds(shot.endS) ?? startS),
      madeWith: text(shot.madeWith, L.madeWith),
      route: text(shot.route, L.route),
      role: oneOf(INTEL_SHOT_ROLES, shot.role),
      shows: text(shot.shows, L.shows),
      camera: text(shot.camera, L.camera),
      transition: text(shot.transition, L.transition),
      onScreenText: text(shot.onScreenText, L.onScreenText),
      confidence: share(shot.confidence),
    });
    if (mapped.length >= L.shots) break;
  }
  return mapped;
}

function frames(value: unknown, shotCount: number): PostIntel["frames"] {
  const mapped: PostIntel["frames"] = [];
  const cells = new Set<number>();
  for (const entry of list(value)) {
    const frame = obj(entry);
    if (frame === null) continue;
    const idx = frame.idx;
    const phash = hash64(frame.phash);
    const dhash = hash64(frame.dhash);
    const role = oneOf(INTEL_FRAME_ROLES, frame.role);
    const layout = list(frame.layout).map(share);
    if (
      typeof idx !== "number" ||
      !Number.isInteger(idx) ||
      idx < 0 ||
      idx >= L.frames ||
      cells.has(idx) ||
      phash === null ||
      dhash === null ||
      role === null ||
      layout.length !== L.layoutCells ||
      layout.some((cell) => cell === null)
    ) {
      continue;
    }
    cells.add(idx);
    const shotIdx = frame.shotIdx;
    mapped.push({
      idx,
      shotIdx:
        typeof shotIdx === "number" &&
        Number.isInteger(shotIdx) &&
        shotIdx >= 0 &&
        shotIdx < L.shots &&
        (shotCount === 0 || shotIdx < shotCount)
          ? shotIdx
          : null,
      tS: seconds(frame.tS) ?? 0,
      role,
      phash,
      dhash,
      palette: palette(frame.palette, L.framePalette),
      textDensity: share(frame.textDensity) ?? 0,
      layout: layout as number[],
      textSource: oneOf(INTEL_TEXT_SOURCES, frame.textSource) ?? "heuristic",
    });
  }
  return mapped.sort((a, b) => a.idx - b.idx);
}

function spriteLayout(value: unknown): PostIntel["spriteLayout"] {
  const layout = obj(value);
  if (layout === null) return null;
  const int = (field: unknown, max: number) =>
    typeof field === "number" && Number.isInteger(field) && field >= 1 && field <= max
      ? field
      : null;
  const cols = int(layout.cols, L.frames);
  const rows = int(layout.rows, L.frames);
  const cellW = int(layout.cellW, 1_080);
  const cellH = int(layout.cellH, 1_920);
  return cols === null || rows === null || cellW === null || cellH === null
    ? null
    : { cols, rows, cellW, cellH };
}

function engagement(value: unknown): PostIntel["engagement"] {
  const numbers = obj(value);
  const capturedAt = typeof numbers?.capturedAt === "string" ? Date.parse(numbers.capturedAt) : NaN;
  if (numbers === null || Number.isNaN(capturedAt)) return null;
  return {
    views: count(numbers.views),
    likes: count(numbers.likes),
    comments: count(numbers.comments),
    shares: count(numbers.shares),
    saves: count(numbers.saves),
    capturedAt: new Date(capturedAt).toISOString(),
    ageDays: within(numbers.ageDays, 0, 100_000),
  };
}

/**
 * cm's intel as `PostIntel` v1. `source` is the post (`intelSource`), `warnings` the optional steps
 * that failed, and `cmVersion` the agent's `cm --version`, used when cm's intel names none. Throws
 * an `IntelError` when the result is still not one the server would take.
 */
export function intelFromCm(
  raw: unknown,
  options: {
    readonly source: IntelSource;
    readonly warnings?: readonly IntelWarning[];
    readonly cmVersion: string;
  },
): PostIntel {
  const intel = obj(raw);
  if (intel === null) {
    throw new IntelError("cm did not print the post's intel");
  }
  if (intel.intelVersion !== INTEL_VERSION) {
    throw new IntelError(`cm printed intel version ${String(intel.intelVersion)}, not 1`);
  }
  const depth = intel.depth === "quick" || intel.depth === "full" ? intel.depth : null;
  if (depth === null) {
    throw new IntelError("cm's intel has no depth");
  }
  const hook = obj(intel.hook);
  const pacing = obj(intel.pacing) ?? {};
  const captions = obj(intel.captions);
  const voice = obj(intel.voice);
  const music = obj(intel.music);
  const cta = obj(intel.cta);
  const ctaText = text(cta?.text, L.ctaText);
  const styleVec = list(intel.styleVec).map(share);
  const mappedShots = shots(intel.shots);

  const candidate: PostIntel = {
    intelVersion: INTEL_VERSION,
    depth,
    reviewed: intel.reviewed === true,
    source: options.source,
    durationS: seconds(intel.durationS) ?? 0,
    aspect: text(intel.aspect, 16),
    language: text(intel.language, 16),
    transcript: text(intel.transcript, L.transcript),
    lines: list(intel.lines)
      .map(obj)
      .flatMap((line) => {
        const words = text(line?.text, L.lineText);
        if (line === null || words === null) return [];
        const startS = seconds(line.startS) ?? 0;
        return [{ startS, endS: seconds(line.endS) ?? startS, text: words }];
      })
      .slice(0, L.lines),
    hook:
      hook === null
        ? null
        : {
            words: text(hook.words, L.hookWords) ?? "",
            endS: seconds(hook.endS) ?? 0,
            visual: text(hook.visual, L.hookVisual),
            onScreenText: text(hook.onScreenText, L.onScreenText),
            type: text(hook.type, L.short),
            patternKey: text(hook.patternKey, L.label),
          },
    beats: list(intel.beats)
      .map(obj)
      .flatMap((beat) => {
        const label = text(beat?.label, L.label);
        if (beat === null || label === null) return [];
        const startS = seconds(beat.startS) ?? 0;
        return [
          {
            label,
            role: oneOf(INTEL_SHOT_ROLES, beat.role),
            startS,
            endS: seconds(beat.endS) ?? startS,
            summary: text(beat.summary, L.beatSummary) ?? "",
          },
        ];
      })
      .slice(0, L.beats),
    pacing: {
      shots: Math.min(count(pacing.shots) ?? mappedShots.length, 10_000),
      avgShotS: within(pacing.avgShotS, 0, L.durationS),
      cutsPerMinute: within(pacing.cutsPerMinute, 0, 600),
      wordsPerMinute: within(pacing.wordsPerMinute, 0, 1_000),
      speechShare: share(pacing.speechShare),
    },
    textStyle: textStyle(intel.textStyle),
    captions:
      captions === null
        ? null
        : {
            present: captions.present === true,
            burnedIn: bool(captions.burnedIn),
            wordsPerLine: within(captions.wordsPerLine, 0, 50),
            position: text(captions.position, L.short),
            style: text(captions.style, L.label),
          },
    voice:
      voice === null
        ? null
        : {
            present: voice.present === true,
            source: oneOf(INTEL_VOICE_SOURCES, voice.source) ?? "unknown",
            gender: text(voice.gender, L.short),
            language: text(voice.language, 16),
          },
    music:
      music === null
        ? null
        : {
            present: music.present === true,
            bpm: within(music.bpm, 0, 400),
            key: text(music.key, 16),
            genre: text(music.genre, L.short),
            source: text(music.source, L.short),
          },
    sfx: list(intel.sfx)
      .map(obj)
      .flatMap((effect) => {
        const type = text(effect?.type, L.short);
        if (effect === null || type === null) return [];
        const times = list(effect.times)
          .map(seconds)
          .filter((time): time is number => time !== null)
          .slice(0, L.sfxTimes);
        return [{ type, times }];
      })
      .slice(0, L.sfx),
    madeWith: madeWith(intel.madeWith),
    palette: palette(intel.palette, L.palette),
    cta:
      cta === null || ctaText === null
        ? null
        : { text: ctaText, type: text(cta.type, L.short), atS: seconds(cta.atS) },
    summary: text(intel.summary, L.summary),
    takeaways: list(intel.takeaways)
      .map((takeaway) => text(takeaway, L.takeaway))
      .filter((takeaway): takeaway is string => takeaway !== null)
      .slice(0, L.takeaways),
    engagement: engagement(intel.engagement),
    hookPhash: hash64(intel.hookPhash),
    styleVec:
      styleVec.length === L.styleVector && styleVec.every((value) => value !== null)
        ? (styleVec as number[])
        : null,
    spriteLayout: spriteLayout(intel.spriteLayout),
    cmVersion: text(intel.cmVersion, 64) ?? (options.cmVersion.slice(0, 64) || "unknown"),
    shots: mappedShots,
    frames: frames(intel.frames, mappedShots.length),
    warnings: (options.warnings ?? []).slice(0, L.warnings).map((warning) => ({
      code: warning.code.slice(0, 64),
      message: warning.message.slice(0, 300),
    })),
  };
  // A frame outside the sprite's grid has no cell to show.
  const layout = candidate.spriteLayout;
  if (layout !== null) {
    candidate.frames = candidate.frames.filter((frame) => frame.idx < layout.cols * layout.rows);
  }
  const parsed = PostIntelSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new IntelError(
      `cm printed intel the server would refuse (${issue?.path.join(".") ?? "intel"}: ${issue?.message ?? "invalid"})`,
    );
  }
  return parsed.data;
}
