import {
  type Channel,
  fromLocalDateTime,
  type ItemPreview,
  type Platform,
  type PostFormat,
  type ScheduledPost,
  toLocalDateTime,
} from "@loomcast/contracts";
import { isPublishedDryRun } from "@/features/calendar/model";
import { PLATFORM_ORDER } from "@/features/channels/platforms";

// The Overview's "Today": the workspace's posts of the day in its own time zone, one tile per item
// and time (an item posted to three channels at once is one tile), and a sentence that sums it up.

/** How a tile reads: a post that went out, waits, needs a decision, or went wrong. */
export type TileState = "published" | "publishing" | "scheduled" | "review" | "planned" | "failed";

export interface TodayTile {
  key: string;
  itemId: string;
  title: string;
  format: PostFormat;
  preview: ItemPreview | null;
  scheduledAt: string;
  /** `HH:mm` in the workspace's zone. */
  time: string;
  platforms: Platform[];
  state: TileState;
  /** All destinations simulated the send or are currently set to do so. */
  dryRun: boolean;
}

/** The most tiles the strip shows; the rest are a link to the calendar away. */
export const MAX_TODAY_TILES = 6;
/** How many of the day's earlier posts stay in view when the day has more than fit. */
const PAST_TILES_KEPT = 2;

/** `[from, to)` of the local day `day` in `zone`, plus `extraDays` after it. */
export function dayRange(day: string, zone: string, extraDays = 0) {
  const start = fromLocalDateTime(day, "00:00", zone);
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + (1 + extraDays) * 86_400_000);
  const end = fromLocalDateTime(next.toISOString().slice(0, 10), "00:00", zone);
  return { from: start.toISOString(), to: end.toISOString() };
}

function tileState(posts: readonly ScheduledPost[]): TileState {
  const statuses = new Set(posts.map((post) => post.status));
  if (statuses.has("failed") || statuses.has("missed")) return "failed";
  if (statuses.has("publishing")) return "publishing";
  if (statuses.has("planned")) {
    return posts.some((post) => post.item.state === "review") ? "review" : "planned";
  }
  if (statuses.has("queued")) return "scheduled";
  return "published";
}

/**
 * The posts of `day` in `zone` as tiles, in time order. Cancelled posts are left out; posts of
 * one item at the same minute share a tile.
 */
export function todayTiles(
  posts: readonly ScheduledPost[],
  day: string,
  zone: string,
  channels: readonly Pick<Channel, "id" | "dryRun">[] = [],
  serverDryRun = false,
): TodayTile[] {
  // Current switches can change the next send, never a completed delivery.
  const dryChannels = new Set(
    channels.filter((channel) => channel.dryRun).map((channel) => channel.id),
  );
  const groups = new Map<string, ScheduledPost[]>();
  for (const post of posts) {
    if (post.status === "cancelled") continue;
    const local = toLocalDateTime(post.scheduledAt, zone);
    if (local.date !== day) continue;
    const key = `${post.itemId}@${local.time}`;
    const group = groups.get(key);
    if (group) group.push(post);
    else groups.set(key, [post]);
  }

  const tiles: TodayTile[] = [];
  for (const [key, group] of groups) {
    const first = group.reduce((a, b) => (a.scheduledAt <= b.scheduledAt ? a : b));
    const platforms = [...new Set(group.map((post) => post.platform))].sort(
      (a, b) => PLATFORM_ORDER.indexOf(a) - PLATFORM_ORDER.indexOf(b),
    );
    tiles.push({
      key,
      itemId: first.itemId,
      title: first.item.title,
      format: first.item.format,
      preview: first.item.preview,
      scheduledAt: first.scheduledAt,
      time: toLocalDateTime(first.scheduledAt, zone).time,
      platforms,
      state: tileState(group),
      dryRun: group.every((post) =>
        post.status === "published"
          ? isPublishedDryRun(post)
          : post.dryRun ||
            (post.status === "queued" && (serverDryRun || dryChannels.has(post.channelId))),
      ),
    });
  }
  return tiles.sort(
    (a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.title.localeCompare(b.title),
  );
}

export interface TodayWindow {
  shown: TodayTile[];
  /** Where the "now" marker goes: before `shown[nowIndex]`; `shown.length` puts it last. */
  nowIndex: number;
  hidden: number;
}

/**
 * The tiles that fit the strip: on a busy day the next posts, with the last couple that went
 * out before them, so "now" stays in view.
 */
export function todayWindow(
  tiles: readonly TodayTile[],
  now: number,
  max = MAX_TODAY_TILES,
): TodayWindow {
  const firstUpcoming = tiles.findIndex((tile) => Date.parse(tile.scheduledAt) > now);
  const split = firstUpcoming === -1 ? tiles.length : firstUpcoming;
  const start = Math.max(0, Math.min(split - PAST_TILES_KEPT, tiles.length - max));
  const shown = tiles.slice(start, start + max);
  return { shown, nowIndex: split - start, hidden: tiles.length - shown.length };
}

export interface TodayCounts {
  published: number;
  dryRuns: number;
  scheduled: number;
  /** Planned posts whose item is not approved yet. */
  waiting: number;
  failed: number;
}

export function todayCounts(tiles: readonly TodayTile[]): TodayCounts {
  const counts: TodayCounts = { published: 0, dryRuns: 0, scheduled: 0, waiting: 0, failed: 0 };
  for (const tile of tiles) {
    if (tile.state === "published") {
      if (tile.dryRun) counts.dryRuns += 1;
      else counts.published += 1;
    } else if (tile.state === "scheduled" || tile.state === "publishing") counts.scheduled += 1;
    else if (tile.state === "review" || tile.state === "planned") counts.waiting += 1;
    else counts.failed += 1;
  }
  return counts;
}

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

function countWord(count: number, capital: boolean): string {
  const word = NUMBER_WORDS[count] ?? String(count);
  return capital ? word : word.toLowerCase();
}

/** "Four posts today, one already out." for the page's line of context. */
export function todaySentence(tiles: readonly TodayTile[]): string {
  if (tiles.length === 0) return "Nothing is planned for today.";
  const { published: out, dryRuns } = todayCounts(tiles);
  const posts = `${countWord(tiles.length, true)} ${tiles.length === 1 ? "post" : "posts"} today`;
  if (dryRuns > 0) {
    const live = out === 0 ? "none" : countWord(out, false);
    return `${posts}. ${countWord(dryRuns, true)} dry ${dryRuns === 1 ? "run" : "runs"}, ${live} live.`;
  }
  if (out === 0) return `${posts}, none out yet.`;
  if (out === tiles.length) return `${posts}, ${tiles.length === 1 ? "already out" : "all out"}.`;
  return `${posts}, ${countWord(out, false)} already out.`;
}

/** "Good morning" until noon, "Good afternoon" until six, then "Good evening". */
export function greeting(hour: number): string {
  if (hour < 5 || hour >= 18) return "Good evening";
  if (hour < 12) return "Good morning";
  return "Good afternoon";
}

/** The first open post after `now`, for "Next post" when today is empty. */
export function nextPost(posts: readonly ScheduledPost[], now: number): ScheduledPost | null {
  let next: ScheduledPost | null = null;
  for (const post of posts) {
    if (post.status !== "queued" && post.status !== "planned") continue;
    if (Date.parse(post.scheduledAt) <= now) continue;
    if (!next || post.scheduledAt < next.scheduledAt) next = post;
  }
  return next;
}
