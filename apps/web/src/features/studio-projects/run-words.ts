import {
  isRetriedStudioErrorKind,
  STUDIO_ERROR_RETRIES,
  STUDIO_LIMITS,
  STUDIO_REVIEW_LABEL,
  type StudioRun,
  type StudioRunProgress,
} from "@loomcast/contracts";
import { toolCommand } from "./format";

// The words a run row uses for each state of a run: why a queued run waits (spec 3a), and what a
// failed run's error kind means and what to do next (spec 4c). Kept apart from the row so the
// rules read in one place and test without rendering.

/** Source platforms as people write them. */
export const SOURCE_PLATFORM_LABELS: Record<string, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  facebook: "Facebook",
  threads: "Threads",
  x: "X",
};

/** What a run is called on its row: `cm analyze`, `Eye review`, or the skill's name. */
export function runLabel(run: Pick<StudioRun, "kind" | "tool" | "skill">): string {
  if (run.kind === "review") return STUDIO_REVIEW_LABEL;
  if (run.kind === "skill") return run.skill?.name ?? "Skill run";
  return toolCommand(run.tool);
}

/** A running review counts shots: "shot 6 of 14". Null when there is nothing to count. */
export function reviewPhase(progress: StudioRunProgress | null): string | null {
  if (progress?.done === undefined || progress.total === undefined) return null;
  return `shot ${progress.done} of ${progress.total}`;
}

/** "The studio Mac is busy.", "Both Macs are busy.", "All 3 Macs are busy." */
export function busyMacsText(online: number): string {
  if (online <= 1) return "The studio Mac is busy.";
  if (online === 2) return "Both Macs are busy.";
  return `All ${online} Macs are busy.`;
}

/** "1 run ahead of this one.", or "It is next." */
export function aheadText(ahead: number | undefined): string {
  if (ahead === undefined) return "It starts when one is free.";
  if (ahead === 0) return "It is next.";
  return `${ahead} ${ahead === 1 ? "run" : "runs"} ahead of this one.`;
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** A time today as `14:32`. */
export function formatTimeOfDay(at: string): string {
  return clock.format(new Date(at));
}

/** What a run needs that a Mac without it lacks, for `no_capable_agent`. */
function capability(run: Pick<StudioRun, "kind">): string {
  if (run.kind === "review") return "eye reviews";
  if (run.kind === "skill") return "skills";
  return "cm";
}

/** How a waiting row looks: an amber dot (nothing can take it), a spinner, or a clock. */
export type WaitTone = "amber" | "spinner" | "clock";

/** The way on from a waiting row, if any. */
export type WaitAction = "devices" | "analyse_again" | "try_now";

export interface WaitView {
  tone: WaitTone;
  text: string;
  action: WaitAction | null;
}

export interface WaitContext {
  /** Whether any studio Mac is online; decides the row when the server gave no reason. */
  agentOnline: boolean;
  /** Paired Macs online now, for "Both Macs are busy". */
  onlineMacs: number;
  /** The source's platform, for "Instagram asked us to slow down". */
  platform: string | null;
}

/** Why a backed-off run failed last, in a few words: "Instagram asked us to slow down." */
function backoffCause(run: StudioRun, platform: string | null): string {
  const mac = run.device?.name ?? "the studio Mac";
  switch (run.error?.code) {
    case "rate_limited":
      return `${(platform && SOURCE_PLATFORM_LABELS[platform]) ?? "The platform"} asked us to slow down.`;
    case "network":
      return `Network problem on ${mac}.`;
    case "item_busy":
      return `Another run is using this post on ${mac}.`;
    default:
      return "It failed and waits to try again.";
  }
}

/** "(attempt 2 of 3)" when the kind's limit is known, else "(attempt 2)". */
function attemptText(run: StudioRun): string {
  const kind = run.error?.code;
  const max =
    kind && isRetriedStudioErrorKind(kind) ? STUDIO_ERROR_RETRIES[kind].maxAttempts : null;
  return max === null ? `(attempt ${run.attempt})` : `(attempt ${run.attempt} of ${max})`;
}

/**
 * Why a queued run waits, in the words of section 3a. A run the server gave no reason for
 * (an older API) waits for any Mac, or for one to come online.
 */
export function waitView(run: StudioRun, context: WaitContext): WaitView {
  const wait = run.wait;
  const reason = wait?.reason ?? (context.agentOnline ? "busy" : "no_agent");
  const mac = wait?.deviceName ?? "The studio Mac";
  switch (reason) {
    case "no_agent":
      return {
        tone: "amber",
        text: "No studio Mac is online. It starts when one connects.",
        action: "devices",
      };
    case "no_capable_agent": {
      const what = capability(run);
      const who = wait?.deviceName ? `${wait.deviceName} is` : "A studio Mac is";
      return {
        tone: "amber",
        text: `${who} online but cannot run ${what}. It starts when a Mac with ${what} connects.`,
        action: "devices",
      };
    }
    case "busy":
      return wait
        ? {
            tone: "spinner",
            text: `${busyMacsText(context.onlineMacs)} ${aheadText(wait.ahead)}`,
            action: null,
          }
        : { tone: "spinner", text: "Waiting for a free studio Mac.", action: null };
    case "device_offline":
      return {
        tone: "amber",
        text: `Waits for ${mac}, which holds this analysis. It is offline.`,
        action: "analyse_again",
      };
    case "device_busy":
      return {
        tone: "spinner",
        text:
          wait?.ahead === undefined || wait.ahead === 0
            ? `Waits for ${mac} to finish its current run.`
            : `Waits for ${mac} (${wait.ahead} ${wait.ahead === 1 ? "run" : "runs"} ahead).`,
        action: null,
      };
    case "backoff":
      return {
        tone: "clock",
        text: [
          backoffCause(run, context.platform),
          wait?.retryAt
            ? `Tries again at ${formatTimeOfDay(wait.retryAt)} ${attemptText(run)}.`
            : `Tries again soon ${attemptText(run)}.`,
        ].join(" "),
        action: "try_now",
      };
  }
}

/** Whether a run tied to an offline Mac has waited long enough to make "Run on any Mac" first. */
export function waitedLongForMac(run: StudioRun, now: number): boolean {
  return (
    run.wait?.reason === "device_offline" &&
    now - Date.parse(run.createdAt) >= STUDIO_LIMITS.offlineAffinityHintMs
  );
}

/** The way on from a failed row, beside Run again and Details. */
export type FailureAction = "upload_instead" | "run_on_mac" | "analyse_again";

export const FAILURE_ACTION_LABELS: Record<FailureAction, string> = {
  upload_instead: "Upload the video instead",
  run_on_mac: "Run it on the Mac",
  analyse_again: "Analyse again",
};

export interface FailureView {
  text: string;
  actions: FailureAction[];
  /** "3 outputs were saved before it failed", when some were. */
  saved: string | null;
}

/**
 * What a failed run's row says, by its error kind (spec 4c); the kind decides, never the
 * message. Kinds the server retries by itself reach here only once no attempt is left. A run
 * without a kind, or with one this app does not know, shows the message it came with.
 */
export function failureView(run: StudioRun, platform: string | null): FailureView {
  const mac = run.device?.name ?? "The studio Mac";
  const message = run.error?.message || "The run failed.";
  const where = (platform && SOURCE_PLATFORM_LABELS[platform]) ?? "The platform";
  let text: string;
  let actions: FailureAction[] = [];
  switch (run.error?.code) {
    case "login_required":
      text = "This post needs a login. Loomcast never uses your accounts.";
      actions = ["upload_instead", "run_on_mac"];
      break;
    case "private_or_removed":
      text = "The post is private or was removed.";
      break;
    case "geo_blocked":
      text = `The post is not available in the country ${run.device?.name ?? "the studio Mac"} is in.`;
      break;
    case "rate_limited":
      text = `${where} kept asking us to slow down (${run.attempt} ${run.attempt === 1 ? "try" : "tries"}). Try again later.`;
      break;
    case "network":
      text = `Network problem on ${run.device?.name ?? "the studio Mac"}.`;
      break;
    case "too_long":
      text = "The video is longer than 15 minutes, the most a run takes.";
      break;
    case "too_large":
      text = "The file is larger than 500 MB, the most a run takes.";
      break;
    case "unsupported_link":
      text = "Paste a link to one post.";
      break;
    case "engine_missing":
      text = `${mac} is missing the breakdown engine (cm analyze setup).`;
      break;
    case "item_busy":
      text = `Another run is using this post on ${run.device?.name ?? "the studio Mac"}.`;
      break;
    case "analysis_missing":
      text = `${mac} no longer has this analysis. Analyse again.`;
      actions = ["analyse_again"];
      break;
    case "timeout":
      text = message.startsWith("Stopped") ? message : "Stopped at the tool's time limit.";
      break;
    case "agent_lost":
      text = `${mac} stopped answering.`;
      break;
    case "upload_failed":
      text = "Saving the outputs failed.";
      break;
    default:
      // `output_missing`, `cm_failed` (the last line `cm` wrote) and anything else.
      text = message;
  }
  const saved =
    run.artifactCount > 0
      ? `${run.artifactCount} ${run.artifactCount === 1 ? "output was" : "outputs were"} saved before it failed.`
      : null;
  return { text, actions, saved };
}

/** What each warning code means, when a warning comes without its own words. */
const WARNING_WORDS: Record<string, string> = {
  stems_failed: "Splitting voice and music failed; the mix was kept.",
  ocr_failed: "On-screen text could not be read.",
  sfx_failed: "Sound effects could not be found.",
  no_speech: "No speech was found.",
  frames_capped: "Only some of the frames were kept.",
  output_skipped: "An optional output was not saved.",
};

/** A warning's line: its own message, or the words for its code. */
export function warningText(warning: { code: string; message: string }): string {
  return warning.message || WARNING_WORDS[warning.code] || warning.code;
}
