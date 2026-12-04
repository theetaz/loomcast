// Calendar arithmetic in a workspace's time zone, with `Intl` only (no library): the local date,
// weekday (Monday 0) and hour of an instant, and the next local midnight.

const WEEKDAYS: Readonly<Record<string, number>> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (found === undefined) {
    found = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, found);
  }
  return found;
}

export interface LocalTime {
  /** `YYYY-MM-DD`. */
  date: string;
  /** Monday 0 to Sunday 6. */
  weekday: number;
  hour: number;
  minute: number;
  second: number;
}

/** `instant` as a clock in `timeZone` reads it (UTC for an unknown zone). */
export function localTime(instant: Date, timeZone: string): LocalTime {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = formatter(timeZone).formatToParts(instant);
  } catch {
    parts = formatter("UTC").formatToParts(instant);
  }
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    weekday: WEEKDAYS[part("weekday")] ?? 0,
    hour: Number(part("hour")) % 24,
    minute: Number(part("minute")),
    second: Number(part("second")),
  };
}

/** `date` (`YYYY-MM-DD`) plus `days`. */
export function addDays(date: string, days: number): string {
  const utc = new Date(`${date}T00:00:00.000Z`);
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

/** The Monday that starts the local week of `instant`. */
export function weekStart(instant: Date, timeZone: string): string {
  const local = localTime(instant, timeZone);
  return addDays(local.date, -local.weekday);
}

/**
 * The next local midnight after `instant` in `timeZone`: when the daily research budgets start
 * again. Found by stepping back from the local clock reading, then correcting for a DST change.
 */
export function nextLocalMidnight(instant: Date, timeZone: string): Date {
  const local = localTime(instant, timeZone);
  const elapsed = ((local.hour * 60 + local.minute) * 60 + local.second) * 1_000;
  const startOfDay = instant.getTime() - elapsed - instant.getUTCMilliseconds();
  let candidate = new Date(startOfDay + 24 * 60 * 60_000);
  // A DST change during the day moves midnight by up to an hour either way.
  for (let i = 0; i < 2; i += 1) {
    const reading = localTime(candidate, timeZone);
    const off = ((reading.hour * 60 + reading.minute) * 60 + reading.second) * 1_000;
    if (off === 0) break;
    candidate = new Date(
      candidate.getTime() + (off > 12 * 60 * 60_000 ? 24 * 60 * 60_000 - off : -off),
    );
  }
  return candidate;
}
