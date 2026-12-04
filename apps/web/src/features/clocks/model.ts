import { tzOffset } from "@date-fns/tz";
import { CLOCK_TIME_ZONES_MAX } from "@loomcast/contracts";
import { searchTimeZones } from "@/features/formats/cadence";
import { ZONE_COUNTRY, ZONE_LINKS } from "./data/zones.gen";

/** The most time zones a user can add on top of their local and workspace clocks. */
export const MAX_EXTRA_CLOCKS = CLOCK_TIME_ZONES_MAX;

/** The zone.tab name for `zone`: "Asia/Calcutta" → "Asia/Kolkata", "Etc/UTC" → "UTC". */
export function canonicalZone(zone: string): string {
  return ZONE_LINKS[zone] ?? zone;
}

/** The ISO 3166 country a zone belongs to, or null (UTC, `Etc/*`, an unknown name). */
export function zoneCountry(zone: string): string | null {
  return ZONE_COUNTRY[canonicalZone(zone)] ?? null;
}

let regionNames: Intl.DisplayNames | null | undefined;

/** "LK" → "Sri Lanka"; the code itself where the browser has no name for it. */
export function countryName(code: string): string {
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(["en"], { type: "region" });
    } catch {
      regionNames = null;
    }
  }
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** "LK" → "🇱🇰", from the two regional indicator letters. */
export function flagEmoji(code: string): string {
  return [...code.toUpperCase()]
    .map((letter) => String.fromCodePoint(0x1f1e6 + letter.charCodeAt(0) - 65))
    .join("");
}

/** "Asia/Colombo" → "Colombo", "America/Argentina/Buenos_Aires" → "Buenos Aires". */
export function cityOf(timeZone: string): string {
  return (timeZone.split("/").pop() ?? timeZone).replaceAll("_", " ");
}

/** "Etc/GMT+5" is five hours behind UTC: POSIX inverts the sign. */
const ETC_GMT_RE = /^Etc\/GMT([+-])(\d{1,2})$/;

/** What a clock is called: the city of its zone, "UTC", or "UTC−5" for `Etc/GMT+5`. */
export function clockLabel(zone: string): string {
  const canonical = canonicalZone(zone);
  const etc = ETC_GMT_RE.exec(canonical);
  if (etc) {
    const [, sign, hours] = etc;
    return Number(hours) === 0 ? "UTC" : `UTC${sign === "+" ? "−" : "+"}${Number(hours)}`;
  }
  return cityOf(canonical);
}

/** The zone's name for people: "America/New_York" → "America/New York". */
export function zoneDisplayName(zone: string): string {
  return canonicalZone(zone).replaceAll("_", " ");
}

/** Minutes ahead of UTC in `zone` at `at`, or null when the browser does not know the zone. */
export function offsetMinutes(zone: string, at: number): number | null {
  try {
    const minutes = tzOffset(zone, new Date(at));
    return Number.isFinite(minutes) ? minutes : null;
  } catch {
    return null;
  }
}

/** 0 → "UTC", 330 → "UTC+5:30", −240 → "UTC−4", with a real minus sign. */
export function formatOffset(minutes: number): string {
  if (minutes === 0) return "UTC";
  const sign = minutes < 0 ? "−" : "+";
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  return `UTC${sign}${hours}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
}

/** True when the browser can show the time in `zone`. */
export function isKnownZone(zone: string): boolean {
  return offsetMinutes(zone, Date.now()) !== null;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(kind: string, zone: string, options: Intl.DateTimeFormatOptions) {
  const key = `${kind}\n${zone}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(kind === "ymd" ? "en-CA" : "en-GB", {
      timeZone: zone,
      ...options,
    });
    formatters.set(key, format);
  }
  return format;
}

/** "19:42", 24-hour like the rest of the app; "" for a zone the browser does not know. */
export function formatClockTime(zone: string, at: number): string {
  try {
    return formatter("time", zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
      at,
    );
  } catch {
    return "";
  }
}

/** "Fri 4 Dec" in `zone`. */
export function formatClockDate(zone: string, at: number): string {
  try {
    return formatter("date", zone, { weekday: "short", day: "numeric", month: "short" }).format(at);
  } catch {
    return "";
  }
}

/** "Sat" (or "Saturday" with `long`) in `zone`. */
export function formatWeekday(zone: string, at: number, long = false): string {
  try {
    return formatter(long ? "weekday-long" : "weekday", zone, {
      weekday: long ? "long" : "short",
    }).format(at);
  } catch {
    return "";
  }
}

/** An ISO date-time with the zone's offset, for `<time dateTime>`: "2026-12-04T19:42+05:30". */
export function clockDateTime(zone: string, at: number): string | undefined {
  const minutes = offsetMinutes(zone, at);
  if (minutes === null) return undefined;
  const local = new Date(at + minutes * 60_000).toISOString().slice(0, 16);
  const sign = minutes < 0 ? "-" : "+";
  const hours = String(Math.floor(Math.abs(minutes) / 60)).padStart(2, "0");
  const rest = String(Math.abs(minutes) % 60).padStart(2, "0");
  return `${local}${sign}${hours}:${rest}`;
}

function calendarDay(zone: string, at: number): number | null {
  try {
    const [year, month, day] = formatter("ymd", zone, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .format(at)
      .split("-")
      .map(Number);
    if (year === undefined || month === undefined || day === undefined) return null;
    return Date.UTC(year, month - 1, day) / 86_400_000;
  } catch {
    return null;
  }
}

/** The zone's calendar date minus the local one at `at`: −1 (yesterday), 0 or 1 (tomorrow). */
export function dayShift(zone: string, localZone: string, at: number): -1 | 0 | 1 {
  const there = calendarDay(zone, at);
  const here = calendarDay(localZone, at);
  if (there === null || here === null) return 0;
  return Math.sign(there - here) as -1 | 0 | 1;
}

/** "Today", "Tomorrow" or "Yesterday" for a `dayShift`. */
export function dayWord(shift: -1 | 0 | 1): string {
  return shift === 0 ? "Today" : shift > 0 ? "Tomorrow" : "Yesterday";
}

/** "same time as you", "9 h 30 min ahead of you", "5 h behind you". */
export function differenceText(zone: string, localZone: string, at: number): string | null {
  const there = offsetMinutes(zone, at);
  const here = offsetMinutes(localZone, at);
  if (there === null || here === null) return null;
  const minutes = there - here;
  if (minutes === 0) return "same time as you";
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  const amount = [hours ? `${hours} h` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ");
  return `${amount} ${minutes > 0 ? "ahead of" : "behind"} you`;
}

/** The browser's own zone, canonical; UTC when it cannot tell. */
export function browserZone(): string {
  try {
    return canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  } catch {
    return "UTC";
  }
}

export type ClockRole = "workspace" | "local";

/** One clock to show. */
export interface Clock {
  /** Canonical zone name. */
  zone: string;
  /** Empty for a zone the user added. */
  roles: ClockRole[];
  /** Another zone folded into this clock because it shows the same time (canonical). */
  also: string[];
  /** False when the browser cannot show the time in this zone. */
  known: boolean;
}

export interface ResolveClocksInput {
  workspaceZone: string | null;
  localZone: string;
  extras: readonly string[];
  at: number;
}

/**
 * The clocks to show, in order: the workspace's, the viewer's local one, then the added zones.
 *
 * - Workspace and local merge into one clock (named after the local zone) when they show the
 *   same time right now, even as different zones (Colombo and Kolkata). If daylight saving later
 *   pulls them apart, two clocks come back.
 * - An added zone is left out only when it is the same zone as the workspace, local or an earlier
 *   added clock: one that merely shares an offset was added on purpose.
 */
export function resolveClocks({
  workspaceZone,
  localZone,
  extras,
  at,
}: ResolveClocksInput): Clock[] {
  const local = canonicalZone(localZone);
  const workspace = workspaceZone === null ? null : canonicalZone(workspaceZone);
  const clock = (zone: string, roles: ClockRole[], also: string[] = []): Clock => ({
    zone,
    roles,
    also,
    known: offsetMinutes(zone, at) !== null,
  });

  const clocks: Clock[] = [];
  if (workspace === null) {
    clocks.push(clock(local, ["local"]));
  } else {
    const localOffset = offsetMinutes(local, at);
    const merged = localOffset !== null && localOffset === offsetMinutes(workspace, at);
    if (merged) {
      clocks.push(clock(local, ["local", "workspace"], workspace === local ? [] : [workspace]));
    } else {
      clocks.push(clock(workspace, ["workspace"]), clock(local, ["local"]));
    }
  }

  const seen = new Set(clocks.flatMap((entry) => [entry.zone, ...entry.also]));
  for (const extra of extras) {
    const zone = canonicalZone(extra);
    if (seen.has(zone)) continue;
    seen.add(zone);
    clocks.push(clock(zone, []));
  }
  return clocks;
}

/** A saved zone and, when `resolveClocks` left it out, the clock it repeats. */
export interface SavedZone {
  /** As saved. */
  saved: string;
  zone: string;
  duplicateOf: "local" | "workspace" | "added" | null;
}

/**
 * Every saved zone in order, so each can be moved and removed even when it shows no clock of its
 * own: one equal to the local or workspace zone, or saved twice under two names.
 */
export function savedZones(extras: readonly string[], clocks: readonly Clock[]): SavedZone[] {
  const fixed = clocks.filter((entry) => entry.roles.length > 0);
  const seen = new Set<string>();
  return extras.map((saved) => {
    const zone = canonicalZone(saved);
    let duplicateOf: SavedZone["duplicateOf"] = null;
    const owner = fixed.find((entry) => entry.zone === zone || entry.also.includes(zone));
    if (owner) {
      duplicateOf = owner.zone === zone && owner.roles.includes("local") ? "local" : "workspace";
    } else if (seen.has(zone)) {
      duplicateOf = "added";
    }
    seen.add(zone);
    return { saved, zone, duplicateOf };
  });
}

/**
 * Zones matching a city or zone name first (`searchTimeZones`), then zones whose country name
 * starts with, then contains, the query: "sri lanka" finds Asia/Colombo.
 */
export function searchClockZones(query: string, list: readonly string[]): string[] {
  const byName = searchTimeZones(query, list);
  const needle = query.trim().toLowerCase();
  if (!needle) return byName;
  const found = new Set(byName);
  const starts: string[] = [];
  const contains: string[] = [];
  for (const zone of list) {
    if (found.has(zone)) continue;
    const code = zoneCountry(zone);
    if (!code) continue;
    const name = countryName(code).toLowerCase();
    if (name.startsWith(needle)) starts.push(zone);
    else if (name.includes(needle)) contains.push(zone);
  }
  return [...byName, ...starts, ...contains];
}
