import type {
  PostIntelShot,
  ResearchPostDetail,
  ResearchTask,
  StoredPostIntel,
  StudioErrorKind,
} from "@loomcast/contracts";
import { formatTimeOfDay } from "@/features/studio-projects/run-words";
import { formatAt, RESEARCH_PLATFORM_LABELS } from "../posts/format";

// The words of a post's page for each state of 5e: listed only, queued (and why it waits),
// extracting, done, done with warnings, failed by kind (with the way on) and unavailable. Kept
// apart from the page so the rules read in one place and test without rendering.

/** What a production class is called: `3d_render` is "3D render". */
export function madeWithLabel(value: string | null): string {
  if (!value) return "Unknown";
  const words = value.replace(/[_-]+/g, " ").trim();
  const spelled = words
    .split(" ")
    .map((word) => (/^(3d|2d|ai|ui|tts|cta)$/i.test(word) ? word.toUpperCase() : word))
    .join(" ");
  return spelled.charAt(0).toUpperCase() + spelled.slice(1);
}

/** `0:09–0:16`, or `2.6 s–4.1 s` inside the first ten seconds. */
export function spanText(startS: number, endS: number): string {
  return `${formatAt(startS)}–${formatAt(endS)}`;
}

type IntelBeat = StoredPostIntel["beats"][number];

export interface BeatSegment {
  label: string;
  role: IntelBeat["role"];
  /** Share of the post's length before the beat, 0..100. */
  left: number;
  /** Share of the post's length the beat takes, 0..100. */
  width: number;
  startS: number;
  endS: number;
}

/**
 * The beats laid on a bar as long as the post: each starts at its share of the length and is as
 * wide as its own share. Beats past the end are clipped; a post without a length uses the last
 * beat's end.
 */
export function beatSegments(beats: readonly IntelBeat[], durationS: number | null): BeatSegment[] {
  const total =
    durationS !== null && durationS > 0
      ? durationS
      : Math.max(0, ...beats.map((beat) => beat.endS));
  if (total <= 0) return [];
  const pct = (seconds: number) =>
    Math.round((Math.min(Math.max(seconds, 0), total) / total) * 10_000) / 100;
  return [...beats]
    .sort((a, b) => a.startS - b.startS)
    .map((beat) => ({
      label: beat.label,
      role: beat.role,
      left: pct(beat.startS),
      width: Math.max(0, Math.round((pct(beat.endS) - pct(beat.startS)) * 100) / 100),
      startS: beat.startS,
      endS: beat.endS,
    }));
}

/** The role of the shot a frame was taken from, or the frame's own role. */
export function frameRole(
  frame: { role: "hook" | "shot" | "end"; shotIdx: number | null },
  shots: readonly PostIntelShot[],
): string {
  if (frame.role === "hook") return "hook";
  if (frame.role === "end") return "end";
  const shot = frame.shotIdx === null ? undefined : shots[frame.shotIdx];
  return shot?.role ?? "shot";
}

/** Why a queued extraction waits, in a sentence. */
export function taskWaitText(task: ResearchTask, now: number = Date.now()): string {
  const wait = task.wait;
  const mac = wait?.deviceName ?? "The studio Mac";
  switch (wait?.reason) {
    case "no_agent":
      return "No studio Mac is online. It starts when one connects.";
    case "no_capable_agent":
      return `${wait.deviceName ? `${wait.deviceName} is` : "A studio Mac is"} online but cannot extract posts. It starts when a Mac with cm extract connects.`;
    case "device_offline":
      return `Waits for ${mac}, which is offline.`;
    case "device_busy":
      return `Waits for ${mac}, which is busy.`;
    case "backoff": {
      const at = wait.retryAt && Date.parse(wait.retryAt) > now ? wait.retryAt : null;
      const when = at ? ` It tries again at ${formatTimeOfDay(at)}.` : " It tries again soon.";
      if (task.error?.code === "rate_limited") return `The platform asked us to slow down.${when}`;
      if (task.error) return `The last attempt failed.${when}`;
      return `Today's extractions are used up.${at ? ` It starts at ${formatTimeOfDay(at)}.` : " It starts tomorrow."}`;
    }
    case "busy": {
      const ahead = wait.ahead;
      if (ahead === undefined) return "Waiting for a free studio Mac.";
      if (ahead === 0) return "Waiting for a free studio Mac. It is next.";
      return `Waiting for a free studio Mac. ${ahead} ${ahead === 1 ? "task" : "tasks"} ahead.`;
    }
    default:
      return "Waiting for a studio Mac.";
  }
}

/** A failed extraction's headline per error kind; the server's message follows it. */
const FAILURE_TITLES: Record<StudioErrorKind, string> = {
  login_required: "The platform wants a login for this post",
  private_or_removed: "The post is private or was removed",
  geo_blocked: "The post is not available where the studio Mac is",
  rate_limited: "The platform asked us to slow down",
  network: "The download was cut off",
  too_long: "The video is too long to extract",
  too_large: "The video is too large to extract",
  unsupported_link: "This link is not one post",
  engine_missing: "The breakdown engine is not set up",
  item_busy: "Another run was using this post",
  analysis_missing: "The studio Mac no longer had the files",
  timeout: "The extraction took too long",
  agent_lost: "The studio Mac stopped answering",
  upload_failed: "The frames could not be stored",
  output_missing: "The extraction wrote no breakdown",
  cm_failed: "cm stopped with an error",
};

export type FailureWay = "extract_again" | "paste_into_project" | null;

export interface PostFailure {
  title: string;
  message: string;
  /** What to do next: try again, or (behind a login wall) take the video in by hand. */
  way: FailureWay;
}

/** A failed extraction in words, with the way on. */
export function failureOf(detail: ResearchPostDetail): PostFailure | null {
  if (detail.post.extractStatus !== "failed") return null;
  const error = detail.post.extractError ?? detail.task?.error ?? null;
  const kind = error?.code as StudioErrorKind | undefined;
  const known = kind && kind in FAILURE_TITLES ? kind : null;
  const platform = RESEARCH_PLATFORM_LABELS[detail.post.platform];
  const title = known
    ? known === "login_required"
      ? `${platform} wants a login for this post`
      : FAILURE_TITLES[known]
    : "The extraction failed";
  const final =
    known === "login_required" ||
    known === "private_or_removed" ||
    known === "geo_blocked" ||
    known === "unsupported_link";
  return {
    title,
    message:
      known === "login_required"
        ? "We never sign in to platforms. Paste the link into a project and upload the video file to study it there."
        : (error?.message ?? "No reason was given."),
    way: known === "login_required" ? "paste_into_project" : final ? null : "extract_again",
  };
}

const WARNING_TEXT: Record<string, string> = {
  sprite_skipped: "Keyframes were not kept: the workspace's frames budget is full. The cover was.",
  ocr_failed: "On-screen text was measured without OCR, so text positions are estimates.",
  cleanup_failed: "The studio Mac could not delete the downloaded files. Check its library.",
};

/** A warning of the extraction in words. */
export function intelWarningText(warning: { code: string; message: string }): string {
  return WARNING_TEXT[warning.code] ?? warning.message;
}

const removedDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "The post was removed on 2 Dec 2026." and its kin, for an unavailable post. */
export function unavailableText(detail: ResearchPostDetail): string | null {
  const { availability, checkedAt } = detail.post;
  if (availability === "ok") return null;
  const on = checkedAt ? ` on ${removedDate.format(new Date(checkedAt))}` : "";
  switch (availability) {
    case "private_or_removed":
      return `The post was removed or made private${on}. What we measured is kept.`;
    case "geo_blocked":
      return `The post stopped opening where the studio Mac is${on}. What we measured is kept.`;
    default:
      return `The post started asking for a login${on}. What we measured is kept.`;
  }
}

// ---------------------------------------------------------------------------------------------
// Made of and Signature

const languageNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" });
  } catch {
    return null;
  }
})();

/** `en` is "English"; an unknown code stays as it is. */
export function languageName(code: string | null): string | null {
  if (!code) return null;
  try {
    return languageNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

const percent = (share: number) => `${Math.round(share * 100)}%`;
const oneDecimal = (value: number) => `${Math.round(value * 10) / 10}`;

/** "5.1 cuts a minute · 11.8 s a shot · 168 words a minute · speech 92%". */
export function pacingText(pacing: StoredPostIntel["pacing"]): string {
  const parts = [
    pacing.cutsPerMinute !== null ? `${oneDecimal(pacing.cutsPerMinute)} cuts a minute` : null,
    pacing.avgShotS !== null ? `${oneDecimal(pacing.avgShotS)} s a shot` : null,
    pacing.wordsPerMinute !== null ? `${Math.round(pacing.wordsPerMinute)} words a minute` : null,
    pacing.speechShare !== null ? `speech ${percent(pacing.speechShare)}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : `${pacing.shots} shots`;
}

const VOICE_SOURCES = { human: "A person", tts: "Text to speech", unknown: "A voice" } as const;

/** "A person, male, English", "Text to speech", "No voice". */
export function voiceText(voice: StoredPostIntel["voice"]): string {
  if (!voice?.present) return "No voice";
  return [VOICE_SOURCES[voice.source], voice.gender, languageName(voice.language)]
    .filter(Boolean)
    .join(", ");
}

/** "92 BPM · A minor · ambient · licensed", or "None". */
export function musicText(music: StoredPostIntel["music"]): string {
  if (!music?.present) return "None";
  const parts = [
    music.bpm !== null ? `${Math.round(music.bpm)} BPM` : null,
    music.key,
    music.genre,
    music.source,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Present";
}

/** "Whoosh ×3, impact ×1", or "None". */
export function sfxText(sfx: StoredPostIntel["sfx"]): string {
  if (sfx.length === 0) return "None";
  return sfx
    .map((effect, index) => {
      const name =
        index === 0 ? effect.type.charAt(0).toUpperCase() + effect.type.slice(1) : effect.type;
      return `${name} ×${effect.times.length}`;
    })
    .join(", ");
}

/** "Caps, bold, animated · top and middle · covers 6%", or "No text". */
export function textStyleText(style: StoredPostIntel["textStyle"]): string {
  if (!style) return "No text";
  const look = [style.caps ? "Caps" : null, style.weight, style.animated ? "animated" : null]
    .filter(Boolean)
    .join(", ");
  const where =
    style.positions.length > 1
      ? `${style.positions.slice(0, -1).join(", ")} and ${style.positions.at(-1)}`
      : style.positions[0];
  return [look || null, where ?? null, `covers ${percent(style.density)}`]
    .filter(Boolean)
    .join(" · ");
}

/** "Burned in, 3 words a line, middle, pop", or "None". */
export function captionsText(captions: StoredPostIntel["captions"]): string {
  if (!captions?.present) return "None";
  return [
    captions.burnedIn === false ? "Added by the platform" : captions.burnedIn ? "Burned in" : null,
    captions.wordsPerLine !== null ? `${Math.round(captions.wordsPerLine)} words a line` : null,
    captions.position,
    captions.style,
  ]
    .filter(Boolean)
    .join(", ");
}

/** "3D render 70%, Screen recording 30%", biggest first. */
export function madeWithText(madeWith: StoredPostIntel["madeWith"]): string {
  const entries = Object.entries(madeWith).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return "Unknown";
  return entries.map(([kind, share]) => `${madeWithLabel(kind)} ${percent(share)}`).join(", ");
}

/** The call to action and where it comes. */
export function ctaText(cta: StoredPostIntel["cta"]): string {
  if (!cta) return "None";
  const at = cta.atS !== null ? `at ${formatAt(cta.atS)}` : null;
  const meta = [cta.type, at].filter(Boolean).join(", ");
  return meta ? `“${cta.text}” (${meta})` : `“${cta.text}”`;
}

/** A 64-bit hash in four groups for reading: `8f3a·1c0e·5b7d·2946`. */
export function hashText(hash: string): string {
  return hash.match(/.{1,4}/g)?.join("·") ?? hash;
}

/** The style vector's five groups, in the order `cm signature` writes them (spec 8b). */
export const STYLE_GROUPS = [
  { key: "colour", label: "Colour", size: 16 },
  { key: "layout", label: "Layout", size: 13 },
  { key: "pacing", label: "Pacing", size: 6 },
  { key: "production", label: "Production", size: 8 },
  { key: "sound", label: "Sound", size: 5 },
] as const;

export interface StyleGroup {
  key: (typeof STYLE_GROUPS)[number]["key"];
  label: string;
  values: number[];
  /** The group's mean, 0..1. */
  mean: number;
}

/** The 48 numbers cut into their groups; null when the vector is missing or not 48 long. */
export function styleGroups(vector: readonly number[] | null): StyleGroup[] | null {
  const total = STYLE_GROUPS.reduce((sum, group) => sum + group.size, 0);
  if (!vector || vector.length !== total) return null;
  let start = 0;
  return STYLE_GROUPS.map((group) => {
    const values = vector
      .slice(start, start + group.size)
      .map((value) => Math.min(1, Math.max(0, value)));
    start += group.size;
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return { key: group.key, label: group.label, values, mean: Math.round(mean * 100) / 100 };
  });
}

/** "#1a1c20 48%, #c8a26b 24%, …" for the palette's spoken name. */
export function paletteText(palette: StoredPostIntel["palette"]): string {
  return palette.map((color) => `${color.hex} ${percent(color.share)}`).join(", ");
}

// ---------------------------------------------------------------------------------------------
// Numbers at capture

const capturedDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

/** "captured 3 Dec, 9 days after posting", from the intel's capture or the post's last listing. */
export function capturedText(detail: ResearchPostDetail): string {
  const engagement = detail.intel?.engagement;
  const at = engagement?.capturedAt ?? detail.snapshots.at(-1)?.capturedAt ?? detail.post.updatedAt;
  const posted = detail.post.postedAt ? Date.parse(detail.post.postedAt) : null;
  const age =
    engagement?.ageDays ??
    (posted !== null ? Math.max(0, Math.round((Date.parse(at) - posted) / 86_400_000)) : null);
  const day = capturedDay.format(new Date(at));
  if (age === null) return `captured ${day}`;
  const days = Math.round(age);
  return `captured ${day}, ${days === 0 ? "the day it was posted" : `${days} ${days === 1 ? "day" : "days"} after posting`}`;
}

export interface PostNumbers {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
}

/** The numbers when the post was extracted, else as last listed. */
export function numbersAtCapture(detail: ResearchPostDetail): PostNumbers {
  const engagement = detail.intel?.engagement;
  if (engagement) {
    return {
      views: engagement.views,
      likes: engagement.likes,
      comments: engagement.comments,
      shares: engagement.shares,
      saves: engagement.saves,
    };
  }
  const { views, likes, comments, shares, saves } = detail.post;
  return { views, likes, comments, shares, saves };
}

/** The views of each snapshot, oldest first, skipping captures without them. */
export function viewsOverTime(detail: ResearchPostDetail): number[] {
  return detail.snapshots
    .map((snapshot) => snapshot.views)
    .filter((views): views is number => views !== null);
}
