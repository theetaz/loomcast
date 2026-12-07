import {
  RESEARCH_PLATFORMS,
  type ResearchLandscapePoint,
  type ResearchPlatform,
} from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { useNavigate } from "@tanstack/react-router";
import { type KeyboardEvent, useState, useSyncExternalStore } from "react";
import {
  formatCount,
  formatRelevance,
  pageLabel,
  pageName,
  RESEARCH_PLATFORM_BG,
  RESEARCH_PLATFORM_FILL,
  RESEARCH_PLATFORM_LABELS,
} from "../format";
import { researchPagePath } from "../links";
import {
  formatMetric,
  MAP_METRIC_LABELS,
  type MapLayout,
  type MapMetric,
  type MapPoint,
  mapLayout,
  metricValue,
  NARROW_BOX,
  WIDE_BOX,
} from "./scatter";

const WIDE_QUERY = "(min-width: 48rem)";

function subscribeWide(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener?.("change", onChange);
  return () => query.removeEventListener?.("change", onChange);
}

/** Whether the map is drawn wide (from `md`, as its box's aspect ratio is). */
function useWideMap(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia?.(WIDE_QUERY).matches ?? true,
    () => true,
  );
}

/** What a page's bubble says to assistive technology and in its card. */
export function pointSummary(point: ResearchLandscapePoint, metric: MapMetric): string {
  const value = metricValue(point, metric);
  return [
    `Relevance ${formatRelevance(point.relevance)}`,
    value === null
      ? `${MAP_METRIC_LABELS[metric]} unknown`
      : `${MAP_METRIC_LABELS[metric].toLowerCase()} ${formatMetric(metric, value)}`,
    point.followers === null ? null : `${formatCount(point.followers)} followers`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The platforms of the legend, in their fixed order. */
function legendPlatforms(points: readonly ResearchLandscapePoint[]): ResearchPlatform[] {
  const present = new Set(points.map((point) => point.page.platform));
  return RESEARCH_PLATFORMS.filter((platform) => present.has(platform));
}

export function MapLegend({
  points,
  highlighted = false,
}: {
  points: readonly ResearchLandscapePoint[];
  /** Adds the key of the dashed ring around pages behind today's ideas. */
  highlighted?: boolean;
}) {
  return (
    <ul
      aria-label="Legend"
      className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-muted-foreground text-xs"
    >
      {legendPlatforms(points).map((platform) => (
        <li key={platform} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn("size-2 rounded-full", RESEARCH_PLATFORM_BG[platform])}
          />
          {RESEARCH_PLATFORM_LABELS[platform]}
        </li>
      ))}
      <li>Ring: breakout in the last 14 days</li>
      {highlighted ? (
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 rounded-full border border-primary border-dashed"
          />
          In today's ideas
        </li>
      ) : null}
      <li>Size: followers</li>
    </ul>
  );
}

/**
 * The map: pages by relevance to the niche (x) and the chosen measure (y), bubble area by
 * followers, colour by platform, a ring for a recent breakout. Each bubble is a link: hover or
 * focus shows the page's card, Enter or a click opens the page. Its box keeps a fixed aspect
 * ratio (wide from `md`, 4:3 under it), so nothing moves when the data arrives.
 */
export function LandscapeMap({
  points,
  metric,
  workspaceSlug,
  now,
  highlight,
}: {
  points: readonly ResearchLandscapePoint[];
  metric: MapMetric;
  workspaceSlug: string;
  now: number;
  /** Pages whose posts back today's proven ideas: drawn with a dashed ring. */
  highlight?: ReadonlySet<string>;
}) {
  const wide = useWideMap();
  const layout = mapLayout(points, metric, wide ? WIDE_BOX : NARROW_BOX, now);
  const navigate = useNavigate();
  const [active, setActive] = useState<string | null>(null);
  const shown = layout.points.find((entry) => entry.point.page.id === active) ?? null;
  const open = (entry: MapPoint) =>
    void navigate({ href: researchPagePath(workspaceSlug, entry.point.page.id) });

  return (
    <figure
      data-slot="landscape-map"
      aria-label={`Pages by relevance to the niche and ${MAP_METRIC_LABELS[metric].toLowerCase()}`}
      className="relative m-0 aspect-[4/3] w-full md:aspect-[800/440]"
    >
      <svg
        viewBox={`0 0 ${layout.box.width} ${layout.box.height}`}
        className="absolute inset-0 size-full overflow-visible"
      >
        <title>Map of pages</title>
        <Axes layout={layout} metric={metric} />
        {layout.points.map((entry) => (
          <Bubble
            key={entry.point.page.id}
            entry={entry}
            metric={metric}
            inIdeas={highlight?.has(entry.point.page.id) ?? false}
            active={entry.point.page.id === active}
            onShow={() => setActive(entry.point.page.id)}
            onHide={() =>
              setActive((current) => (current === entry.point.page.id ? null : current))
            }
            onOpen={() => open(entry)}
          />
        ))}
      </svg>
      {shown ? <PageCard entry={shown} layout={layout} metric={metric} /> : null}
      {layout.points.length === 0 ? (
        <figcaption className="absolute inset-0 flex items-center justify-center p-6">
          <span className="max-w-sm text-pretty rounded-lg bg-card/90 p-3 text-center text-muted-foreground text-sm shadow-card">
            Pages land here once they are scored against your niche and have{" "}
            {MAP_METRIC_LABELS[metric].toLowerCase()}. Scoring runs a minute after the niche or a
            listing changes.
          </span>
        </figcaption>
      ) : null}
    </figure>
  );
}

function Axes({ layout, metric }: { layout: MapLayout; metric: MapMetric }) {
  const { box } = layout;
  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: axes and captions are drawing; the table below the map carries the numbers.
    <g aria-hidden="true" className="fill-muted-foreground text-[11px]">
      {layout.yTicks.map((tick) => (
        <g key={tick.value}>
          <line
            x1={box.left}
            x2={box.right}
            y1={tick.at}
            y2={tick.at}
            className="stroke-chart-grid"
          />
          <text x={box.left - 8} y={tick.at + 4} textAnchor="end">
            {tick.label}
          </text>
        </g>
      ))}
      {layout.xTicks.map((tick) => (
        <text key={tick.value} x={tick.at} y={box.bottom + 18} textAnchor="middle">
          {tick.label}
        </text>
      ))}
      <line
        x1={layout.midX}
        x2={layout.midX}
        y1={box.top}
        y2={box.bottom}
        strokeDasharray="3 4"
        className="stroke-chart-axis"
      />
      <line
        x1={box.left}
        x2={box.right}
        y1={layout.midY}
        y2={layout.midY}
        strokeDasharray="3 4"
        className="stroke-chart-axis"
      />
      <text x={box.right - 6} y={box.top + 12} textAnchor="end">
        Study first
      </text>
      <text x={box.left + 6} y={box.top + 12}>
        Big, off-niche
      </text>
      <text x={box.right - 6} y={box.bottom - 8} textAnchor="end">
        Close, small
      </text>
      <text x={box.left + 6} y={box.bottom - 8}>
        Ignore
      </text>
      <text x={(box.left + box.right) / 2} y={box.bottom + 36} textAnchor="middle">
        Relevance to the niche
      </text>
      <text
        x={14}
        y={(box.top + box.bottom) / 2}
        textAnchor="middle"
        transform={`rotate(-90 14 ${(box.top + box.bottom) / 2})`}
      >
        {MAP_METRIC_LABELS[metric]}
      </text>
    </g>
  );
}

function Bubble({
  entry,
  metric,
  inIdeas,
  active,
  onShow,
  onHide,
  onOpen,
}: {
  entry: MapPoint;
  metric: MapMetric;
  inIdeas: boolean;
  active: boolean;
  onShow: () => void;
  onHide: () => void;
  onOpen: () => void;
}) {
  const { point, x, y, r, ring } = entry;
  const keyDown = (event: KeyboardEvent<SVGGElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen();
    }
    if (event.key === "Escape") onHide();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG group the router drives; it acts as a link.
    <g
      role="link"
      tabIndex={0}
      data-page-id={point.page.id}
      data-x={x.toFixed(1)}
      data-y={y.toFixed(1)}
      data-r={r.toFixed(1)}
      data-ring={ring ? "" : undefined}
      data-in-ideas={inIdeas ? "" : undefined}
      aria-label={`${pageLabel(point.page)}: ${pointSummary(point, metric)}${inIdeas ? " · in today's ideas" : ""}`}
      className="group cursor-pointer outline-none"
      onMouseEnter={onShow}
      onMouseLeave={onHide}
      onFocus={onShow}
      onBlur={onHide}
      onClick={onOpen}
      onKeyDown={keyDown}
    >
      {inIdeas ? (
        <circle
          cx={x}
          cy={y}
          r={r + (ring ? 8 : 5)}
          fill="none"
          strokeWidth={1.75}
          strokeDasharray="3 3"
          className="stroke-primary"
        />
      ) : null}
      {ring ? (
        <circle
          cx={x}
          cy={y}
          r={r + 4}
          fill="none"
          strokeWidth={1.5}
          className="stroke-foreground"
        />
      ) : null}
      <circle
        cx={x}
        cy={y}
        r={r}
        fillOpacity={0.85}
        strokeWidth={2}
        className={cn(
          RESEARCH_PLATFORM_FILL[point.page.platform],
          "stroke-card group-focus-visible:stroke-ring",
          active && "stroke-foreground",
        )}
      />
      <text
        x={x}
        y={y - r - (inIdeas ? (ring ? 12 : 9) : ring ? 8 : 5)}
        textAnchor="middle"
        className="fill-text-2 text-[11px]"
      >
        {pageName(point.page)}
      </text>
    </g>
  );
}

/** The page's card beside its bubble, placed in the box's own percentages. */
function PageCard({
  entry,
  layout,
  metric,
}: {
  entry: MapPoint;
  layout: MapLayout;
  metric: MapMetric;
}) {
  const left = (entry.x / layout.box.width) * 100;
  const top = (entry.y / layout.box.height) * 100;
  const flip = left > 60;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 w-56 rounded-lg bg-popover p-3 text-popover-foreground text-sm shadow-pop"
      style={{
        top: `${top}%`,
        left: `${left}%`,
        transform: `translate(${flip ? "calc(-100% - 1rem)" : "1rem"}, -50%)`,
      }}
    >
      <p className="truncate font-medium text-foreground">{pageName(entry.point.page)}</p>
      <p className="text-muted-foreground text-xs">
        {[entry.point.page.displayName, RESEARCH_PLATFORM_LABELS[entry.point.page.platform]]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p className="mt-1.5 text-text-2 text-xs tabular-nums">{pointSummary(entry.point, metric)}</p>
      <p className="mt-1.5 text-muted-foreground text-xs">Press Enter or click to open.</p>
    </div>
  );
}
