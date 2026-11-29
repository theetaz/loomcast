import { PLATFORMS, type Platform } from "@loomcast/contracts";
import type { ChartConfig } from "@loomcast/ui/components/chart";

export const PLATFORM_LABELS: Record<Platform, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  threads: "Threads",
  x: "X",
};

/**
 * Each platform keeps one theme chart colour on every chart, so its colour follows the platform
 * and never its rank or the platforms on screen.
 */
export const PLATFORM_SLOT: Record<Platform, 1 | 2 | 3 | 5> = {
  instagram: 1,
  facebook: 2,
  threads: 3,
  x: 5,
};

export function platformColor(platform: Platform): string {
  return `var(--chart-${PLATFORM_SLOT[platform]})`;
}

/** The platform's chart colour as a background, for legend dots and share bars. */
export const PLATFORM_FILL: Record<Platform, string> = {
  instagram: "bg-chart-1",
  facebook: "bg-chart-2",
  threads: "bg-chart-3",
  x: "bg-chart-5",
};

/** A chart config naming every platform, so `var(--color-<platform>)` works in any chart. */
export const PLATFORM_CHART_CONFIG = Object.fromEntries(
  PLATFORMS.map((platform) => [
    platform,
    { label: PLATFORM_LABELS[platform], color: platformColor(platform) },
  ]),
) satisfies ChartConfig;

/** Platforms in the fixed contract order, without duplicates. */
export function orderPlatforms(platforms: Iterable<Platform>): Platform[] {
  const present = new Set(platforms);
  return PLATFORMS.filter((platform) => present.has(platform));
}
