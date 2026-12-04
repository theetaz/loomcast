import {
  RESEARCH_BREAKOUT_RATE_POSTS,
  type ResearchPageHistory,
  type ResearchPageSchedule,
} from "@loomcast/contracts";
import { HOUR_LABELS, WEEKDAY_LABELS } from "@loomcast/ui/components/Heatmap";

// The page profile's numbers and sentences, apart from the drawing so they test without
// rendering: the stat tiles' second lines, the schedule's caption and the followers chart.

const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** "7 of 30 at 3× or more", from the share of the last 30 posts. */
export function breakoutCountText(rate: number | null): string | null {
  if (rate === null) return null;
  const count = Math.round(rate * RESEARCH_BREAKOUT_RATE_POSTS);
  return `${count} of ${RESEARCH_BREAKOUT_RATE_POSTS} at 3× or more`;
}

/** "typical gap 2.2 days", or in hours under a day. */
export function typicalGapText(hours: number | null): string | null {
  if (hours === null) return null;
  return hours < 24
    ? `typical gap ${decimal.format(hours)} hours`
    : `typical gap ${decimal.format(hours / 24)} days`;
}

/** A cell's position as `Tue 18:00`. */
export function cellName(day: number, hour: number): string {
  return `${WEEKDAY_LABELS[day]} ${HOUR_LABELS[hour]}:00`;
}

/** A median outlier marks its cell when its posts did 2× the page's median or better. */
export const SCHEDULE_MARK_OUTLIER = 2;

/** Whether a cell gets the dot. */
export function isMarked(cell: { posts: number; medianOutlier: number | null }): boolean {
  return cell.posts > 0 && (cell.medianOutlier ?? 0) >= SCHEDULE_MARK_OUTLIER;
}

function joinDays(days: readonly number[]): string {
  const names = days.map((day) => WEEKDAY_LABELS[day] as string);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * "Most posts: Tue and Thu, 18:00 to 20:00. Best results: Sat 09:00." The busiest run of hours
 * is the one around the busiest cell, among cells with at least three quarters of its posts; the
 * days are those busy across the same run. "Best results" is the cell whose posts did best.
 */
export function scheduleCaption(schedule: Pick<ResearchPageSchedule, "cells">): string {
  const { cells } = schedule;
  let top = { day: -1, hour: -1, posts: 0 };
  let best = { day: -1, hour: -1, outlier: 0 };
  cells.forEach((row, day) => {
    row.forEach((cell, hour) => {
      if (cell.posts > top.posts) top = { day, hour, posts: cell.posts };
      if (cell.posts > 0 && (cell.medianOutlier ?? 0) > best.outlier) {
        best = { day, hour, outlier: cell.medianOutlier ?? 0 };
      }
    });
  });
  if (top.posts === 0) return "No posts with times yet.";
  const threshold = top.posts * 0.75;
  const busy = (day: number, hour: number) => (cells[day]?.[hour]?.posts ?? 0) >= threshold;
  let start = top.hour;
  let end = top.hour;
  while (start > 0 && busy(top.day, start - 1)) start -= 1;
  while (end < 23 && busy(top.day, end + 1)) end += 1;
  const days = cells
    .map((_, day) => day)
    .filter((day) => {
      for (let hour = start; hour <= end; hour += 1) if (!busy(day, hour)) return false;
      return true;
    });
  const hours =
    start === end
      ? `${HOUR_LABELS[start]}:00`
      : `${HOUR_LABELS[start]}:00 to ${end === 23 ? "24" : HOUR_LABELS[end + 1]}:00`;
  const most = `Most posts: ${joinDays(days)}, ${hours}.`;
  return best.day === -1 ? most : `${most} Best results: ${cellName(best.day, best.hour)}.`;
}

/** The followers chart's box, in viewBox units: the line above, the weekly bars below. */
export const FOLLOWERS_BOX = {
  width: 520,
  height: 200,
  left: 44,
  right: 510,
  lineTop: 10,
  lineBottom: 120,
  barTop: 136,
  barBottom: 172,
  labelY: 190,
} as const;

export interface FollowersChart {
  line: { x: number; y: number; followers: number; on: string }[];
  bars: { x: number; height: number; posts: number; weekStart: string }[];
  yTicks: { y: number; label: string }[];
  xLabels: { x: number; label: string }[];
  barWidth: number;
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const shortDay = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" });

/** "4 Dec", from an ISO day. */
export function formatShortDay(iso: string): string {
  return shortDay.format(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`));
}

/**
 * Followers as a line over the days we hold snapshots for, and posts per week as bars on the
 * same time axis. Null when there are fewer than two snapshots with followers.
 */
export function followersChart(history: ResearchPageHistory): FollowersChart | null {
  const box = FOLLOWERS_BOX;
  const snaps = history.snapshots.filter((snap) => snap.followers !== null);
  if (snaps.length < 2) return null;
  const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  const times = [
    ...snaps.map((snap) => day(snap.capturedOn)),
    ...history.weeks.map((week) => day(week.weekStart)),
  ];
  const first = Math.min(...times);
  const last = Math.max(...times);
  const span = last - first || 1;
  const x = (time: number) => box.left + ((box.right - box.left) * (time - first)) / span;
  const values = snaps.map((snap) => snap.followers as number);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = (high - low) * 0.1 || Math.max(1, high * 0.05);
  const bottom = low - pad;
  const top = high + pad;
  const y = (value: number) =>
    box.lineBottom - ((box.lineBottom - box.lineTop) * (value - bottom)) / (top - bottom);
  const maxPosts = Math.max(1, ...history.weeks.map((week) => week.posts));
  const barWidth = Math.max(
    4,
    Math.min(18, ((box.right - box.left) / Math.max(1, history.weeks.length)) * 0.6),
  );
  const ticks = [0, 1 / 3, 2 / 3, 1].map((share) => bottom + pad + (high - low) * share);
  const labelEvery = Math.max(1, Math.ceil(snaps.length / 5));
  return {
    line: snaps.map((snap) => ({
      x: x(day(snap.capturedOn)),
      y: y(snap.followers as number),
      followers: snap.followers as number,
      on: snap.capturedOn,
    })),
    bars: history.weeks.map((week) => ({
      x: x(day(week.weekStart)),
      height: ((box.barBottom - box.barTop) * week.posts) / maxPosts,
      posts: week.posts,
      weekStart: week.weekStart,
    })),
    yTicks: (high === low ? [high] : ticks).map((value) => ({
      y: y(value),
      label: compact.format(value),
    })),
    xLabels: snaps
      .map((snap, index) => ({ index, snap }))
      .filter(({ index }) => index % labelEvery === 0 || index === snaps.length - 1)
      .map(({ snap }) => ({ x: x(day(snap.capturedOn)), label: formatShortDay(snap.capturedOn) })),
    barWidth,
  };
}
