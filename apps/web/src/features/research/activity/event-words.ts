import {
  RESEARCH_EVENT_DATA,
  RESEARCH_EVENT_GROUPS,
  type ResearchEvent,
  type ResearchEventData,
  type ResearchEventGroup,
  type ResearchEventKind,
  type ResearchRefreshCadence,
} from "@loomcast/contracts";
import { CADENCE_LABELS, plural, RESEARCH_SOURCE_LABELS } from "../format";
import { IDEA_TYPE_LABELS, dayLabel as ideaDayLabel } from "../ideas/words";
import { formatCount, formatOutlier, handleText, RESEARCH_PLATFORM_LABELS } from "../posts/format";

// The activity feed in words: one sentence per event, with an optional second line (the reason a
// listing failed, a breakout's caption) and the tone of its marker. A kind this app does not know
// yet (the server ships first) still reads as a plain line, so new kinds need no lockstep release.

export type EventTone = "neutral" | "good" | "warn" | "bad";

export interface EventWords {
  text: string;
  detail: string | null;
  tone: EventTone;
}

/** The Activity filter's groups, in the order the filter offers them. */
export const EVENT_GROUP_LABELS: Record<ResearchEventGroup, string> = {
  pages: "Pages",
  listings: "Listings and refreshes",
  breakouts: "Breakouts",
  extractions: "Extractions",
  budgets: "Budgets",
  media: "Thumbnails",
  ideas: "Ideas",
};

/** The group an event belongs to, or null for a kind this app does not know. */
export function eventGroup(kind: string): ResearchEventGroup | null {
  for (const [group, kinds] of Object.entries(RESEARCH_EVENT_GROUPS)) {
    if ((kinds as readonly string[]).includes(kind)) return group as ResearchEventGroup;
  }
  return null;
}

/** The event's data, typed by its kind; null when it does not parse (an older or newer shape). */
function dataOf<K extends ResearchEventKind>(
  event: ResearchEvent,
  kind: K,
): ResearchEventData<K> | null {
  if (event.kind !== kind) return null;
  const parsed = RESEARCH_EVENT_DATA[kind].safeParse(event.data);
  return parsed.success ? (parsed.data as ResearchEventData<K>) : null;
}

/** "@handle", from the page as it is now, else as the event wrote it down. */
function who(event: ResearchEvent): string {
  if (event.page) return handleText(event.page.handle, event.page.platform);
  const handle = event.data.handle;
  const platform = event.data.platform;
  if (
    typeof handle === "string" &&
    typeof platform === "string" &&
    platform in RESEARCH_PLATFORM_LABELS
  ) {
    return handleText(handle, platform as keyof typeof RESEARCH_PLATFORM_LABELS);
  }
  return "a page";
}

/** "on Studio Mac", "through the official API", or nothing. */
function where(event: ResearchEvent, listedBy: string | null | undefined): string {
  if (listedBy === "official_api") return " through the official API";
  if (event.device) return ` on ${event.device.name}`;
  if (listedBy === "manual") return " from pasted links";
  return "";
}

function by(event: ResearchEvent): string {
  return event.actor ? ` by ${event.actor.name}` : "";
}

function cadence(value: string): string {
  return (CADENCE_LABELS[value as ResearchRefreshCadence] ?? value).toLowerCase();
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const BUDGET_WORDS = {
  listings: "listings",
  extractions: "extractions",
  frames: "frames storage",
} as const;

function quoted(caption: string | null | undefined): string | null {
  if (!caption) return null;
  const line = caption.replace(/\s+/g, " ").trim();
  return line ? `“${line.length > 140 ? `${line.slice(0, 139)}…` : line}”` : null;
}

/** "today" when the ideas are of the day the event happened, "yesterday", else "Mon 1 Dec". */
function ideasDay(day: string, at: string): string {
  const date = new Date(at);
  const local = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const label = ideaDayLabel(day, local);
  return label === "Today" || label === "Yesterday" ? label.toLowerCase() : label;
}

/** "Page added", for a kind this app does not know yet. */
function plainKind(kind: string): string {
  const words = kind.replace(/[_.]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Something happened";
}

/** One event as a sentence, a second line and a tone. */
export function eventText(event: ResearchEvent): EventWords {
  const page = who(event);
  const line = (text: string, detail: string | null = null, tone: EventTone = "neutral") => ({
    text,
    detail,
    tone,
  });

  switch (event.kind) {
    case "page_added": {
      const data = dataOf(event, "page_added");
      const source = data?.source as keyof typeof RESEARCH_SOURCE_LABELS | undefined;
      const how =
        source && source !== "manual" && source in RESEARCH_SOURCE_LABELS
          ? ` (${RESEARCH_SOURCE_LABELS[source].toLowerCase()})`
          : "";
      return line(`${page} added${by(event)}${how}`, "Its first listing is queued.");
    }
    case "page_removed": {
      const data = dataOf(event, "page_removed");
      const posts = data ? `, with ${plural(data.posts, "post")}` : "";
      return line(`${page} removed${by(event)}${posts}`);
    }
    case "page_paused":
      return line(`${page} paused${by(event)}`, "It is not refreshed until it is resumed.");
    case "page_resumed":
      return line(`${page} resumed${by(event)}`);
    case "page_cadence_changed": {
      const data = dataOf(event, "page_cadence_changed");
      return data
        ? line(
            `${page} now refreshes ${cadence(data.to)}${by(event)}`,
            `It was ${cadence(data.from)}.`,
          )
        : line(`${page}'s refresh changed${by(event)}`);
    }
    case "listing_done": {
      const data = dataOf(event, "listing_done");
      if (!data) return line(`${page} listed`);
      const place = where(event, data.listedBy);
      const verb =
        data.purpose === "first"
          ? `First listing of ${page}`
          : data.purpose === "metrics"
            ? `Numbers of ${page} refreshed`
            : data.purpose === "scan"
              ? `${page} listed for a scan`
              : data.purpose === "manual"
                ? `${page} refreshed on request`
                : `${page} refreshed`;
      const parts = [
        data.created > 0 ? plural(data.created, "new post") : "no new posts",
        ...(data.updated > 0 ? [`${formatCount(data.updated)} updated`] : []),
        ...(data.breakouts > 0 ? [plural(data.breakouts, "breakout")] : []),
      ];
      return line(`${verb}${place}`, `${parts.join(", ")}.`, data.created > 0 ? "good" : "neutral");
    }
    case "listing_failed": {
      const data = dataOf(event, "listing_failed");
      return line(
        `Listing ${page} failed${where(event, data?.listedBy)}`,
        data?.reason.message ?? null,
        "bad",
      );
    }
    case "breakout_detected": {
      const data = dataOf(event, "breakout_detected");
      const score = data
        ? `${formatOutlier(data.outlierScore)} its median`
        : "well above its median";
      const views = data?.views != null ? `, ${formatCount(data.views)} views` : "";
      return line(
        `Breakout on ${page}: ${score}${views}`,
        quoted(data?.caption ?? event.post?.caption),
        "good",
      );
    }
    case "extraction_queued": {
      const data = dataOf(event, "extraction_queued");
      const posts = data ? plural(data.posts, "post") : "Posts";
      const reason = data?.depth === "policy" ? " by the page's extraction policy" : by(event);
      return line(`${posts} queued for extraction${reason}`);
    }
    case "extraction_done": {
      const data = dataOf(event, "extraction_done");
      return line(
        `Extracted a post of ${page}${where(event, null)}`,
        quoted(data?.caption ?? event.post?.caption),
        "good",
      );
    }
    case "extraction_failed": {
      const data = dataOf(event, "extraction_failed");
      return line(
        `Extraction of a post of ${page} failed${where(event, null)}`,
        data?.reason.message ?? null,
        "bad",
      );
    }
    case "budget_hit": {
      const data = dataOf(event, "budget_hit");
      if (!data) return line("A daily budget was used up", null, "warn");
      const resets = data.resetsAt
        ? ` New work waits until ${clock.format(new Date(data.resetsAt))}.`
        : "";
      return line(
        data.budget === "frames"
          ? "The frames budget is full"
          : `Today's ${BUDGET_WORDS[data.budget]} are used up (${formatCount(data.cap)})`,
        `Nothing is dropped.${resets}`,
        "warn",
      );
    }
    case "thumbnails_backfilled": {
      const data = dataOf(event, "thumbnails_backfilled");
      if (!data) return line("Thumbnails fetched");
      const parts = [
        `${plural(data.stored, "thumbnail")} stored`,
        ...(data.avatars > 0 ? [plural(data.avatars, "profile picture")] : []),
        ...(data.failed > 0 ? [`${formatCount(data.failed)} given up on`] : []),
      ];
      return line(
        parts.join(", "),
        data.remaining > 0 ? `${formatCount(data.remaining)} still to fetch.` : "All caught up.",
        data.failed > 0 && data.stored === 0 ? "warn" : "neutral",
      );
    }
    case "ideas_generated": {
      const data = dataOf(event, "ideas_generated");
      if (!data) {
        const ideas = typeof event.data.ideas === "number" ? event.data.ideas : null;
        return line(
          ideas === null ? "Ideas ranked from research" : `${plural(ideas, "idea")} ranked`,
          null,
          ideas === 0 ? "neutral" : "good",
        );
      }
      const day = ideasDay(data.day, event.at);
      const who = data.trigger === "manual" && event.actor ? ` Run by ${event.actor.name}.` : "";
      if (data.ideas === 0 || data.top === null) {
        return line(
          `No ideas for ${day}`,
          `Nothing in the niche broke out or trended.${who}`,
          "neutral",
        );
      }
      const refined = data.method === "model" ? ", refined" : "";
      const next = data.refining ? " A studio Mac refines them next." : "";
      return line(
        `${plural(data.ideas, "idea")} for ${day}${refined}`,
        `Top: ${quoted(data.top.title)} (${Math.round(data.top.score)}, ${IDEA_TYPE_LABELS[data.top.type].toLowerCase()}).${next}${who}`,
        "good",
      );
    }
    default:
      return line(event.page ? `${plainKind(event.kind)}: ${page}` : plainKind(event.kind));
  }
}

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "long",
  day: "numeric",
});
const dayWithYear = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
});

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** "Today", "Yesterday", "Monday, December 1", with the year once it is another year. */
export function dayLabel(at: string, now: number = Date.now()): string {
  const date = new Date(at);
  const today = new Date(now);
  if (dayKey(date) === dayKey(today)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (dayKey(date) === dayKey(yesterday)) return "Yesterday";
  return date.getFullYear() === today.getFullYear()
    ? dayFormat.format(date)
    : dayWithYear.format(date);
}

/** Events in groups of one local day each, in the order given (newest first). */
export function groupByDay<T extends Pick<ResearchEvent, "at">>(
  events: readonly T[],
): { key: string; at: string; events: T[] }[] {
  const days: { key: string; at: string; events: T[] }[] = [];
  for (const event of events) {
    const key = dayKey(new Date(event.at));
    const last = days.at(-1);
    if (last && last.key === key) last.events.push(event);
    else days.push({ key, at: event.at, events: [event] });
  }
  return days;
}
