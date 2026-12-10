// Words and numbers of the Storage & archive page.

const COUNT = new Intl.NumberFormat("en-US");

/** `2,104`. */
export function formatCount(value: number): string {
  return COUNT.format(value);
}

/** `1 file` or `2,104 files`. */
export function filesLabel(files: number): string {
  return `${formatCount(files)} ${files === 1 ? "file" : "files"}`;
}

/** The instant of `hourUtc`:00 UTC on `day`'s UTC date. */
function utcHourOn(day: Date, hourUtc: number): Date {
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hourUtc));
}

/** `8:30 AM` in `timeZone` (the browser's when left out). */
export function localTime(instant: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(instant);
}

/** `03:00 UTC`. */
export function utcHourLabel(hourUtc: number): string {
  return `${String(hourUtc).padStart(2, "0")}:00 UTC`;
}

/** The `Run at` option text: `03:00 UTC · 8:30 AM`. */
export function runHourOption(hourUtc: number, now: Date, timeZone?: string): string {
  return `${utcHourLabel(hourUtc)} · ${localTime(utcHourOn(now, hourUtc), timeZone)}`;
}

/** The local calendar date of `instant`, `2026-11-20`, in `timeZone`. */
function localDate(instant: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(instant);
}

/**
 * The `Run at` helper: `8:30 AM your time (Asia/Colombo)`, with `, the next day` or `, the day
 * before` when the local date differs from the UTC date.
 */
export function runHourHelper(hourUtc: number, now: Date, timeZone?: string): string {
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const instant = utcHourOn(now, hourUtc);
  const utcDay = instant.toISOString().slice(0, 10);
  const day = localDate(instant, zone);
  const shift = day > utcDay ? ", the next day" : day < utcDay ? ", the day before" : "";
  return `${localTime(instant, zone)} your time (${zone})${shift}`;
}

/** `4 min 12 s`, `12 s` or `1 h 5 min`. */
export function formatTook(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** `Nov 3, 2026`. */
export function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

/** `today`, `tomorrow` or `Nov 3`, for the next-run sentence. */
export function relativeDay(instant: Date, now: Date): string {
  const day = localDate(instant);
  if (day === localDate(now)) return "today";
  if (day === localDate(new Date(now.getTime() + 24 * 60 * 60_000))) return "tomorrow";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(instant);
}

/** `Next run tomorrow at 8:30 AM (03:00 UTC).` */
export function nextRunSentence(nextRunAt: string, now: Date): string {
  const at = new Date(nextRunAt);
  return `Next run ${relativeDay(at, now)} at ${localTime(at)} (${utcHourLabel(at.getUTCHours())}).`;
}

/** Plain words before the server's message, for the run error codes people meet most. */
export const RUN_ERROR_WORDS: Readonly<Record<string, string>> = {
  md5_mismatch: "The copy in Drive didn't match, so the file was kept on the server.",
  object_missing: "The file isn't on this server.",
  drive_quota: "Google Drive is full.",
  drive_unavailable: "Google Drive didn't respond.",
  thumbnail_skipped: "No thumbnail was made (ffmpeg is missing).",
};
