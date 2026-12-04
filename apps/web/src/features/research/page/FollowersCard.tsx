import type { ResearchPageHistory } from "@loomcast/contracts";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { ChartDataTable, ChartNote } from "@/features/analytics/chart-kit";
import { formatCount, formatFullCount } from "../format";
import { FOLLOWERS_BOX, followersChart, formatShortDay } from "./numbers";

const longDay = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "History starts 4 Dec 2026". */
export function historyStartsText(startsOn: string | null): string {
  return startsOn
    ? `History starts ${longDay.format(Date.parse(`${startsOn}T00:00:00Z`))}`
    : "No history yet";
}

/**
 * "Followers and posts": followers as a line over the snapshots we hold, posts per week as bars
 * below on the same days. The drawing keeps its aspect ratio, and the numbers are also a table
 * for screen readers. Before two snapshots exist it says when history starts.
 */
export function FollowersCard({
  history,
  className,
}: {
  history: ResearchPageHistory | undefined;
  className?: string;
}) {
  const chart = history ? followersChart(history) : null;
  const box = FOLLOWERS_BOX;
  const lastPoint = chart?.line.at(-1);
  return (
    <SectionCard
      title="Followers and posts"
      note={history ? historyStartsText(history.startsOn) : undefined}
      className={cn("h-full", className)}
      contentClassName="flex flex-1 flex-col gap-2"
    >
      {history === undefined ? (
        <Skeleton aria-hidden="true" className="aspect-[520/200] w-full" />
      ) : chart && lastPoint ? (
        <>
          <svg
            viewBox={`0 0 ${box.width} ${box.height}`}
            role="img"
            aria-label={`Followers went from ${formatFullCount(chart.line[0]?.followers)} to ${formatFullCount(lastPoint.followers)} over ${chart.line.length} snapshots.`}
            className="block aspect-[520/200] w-full overflow-visible"
          >
            <g className="fill-muted-foreground text-[11px]">
              {chart.yTicks.map((tick) => (
                <g key={tick.label}>
                  <line
                    x1={box.left}
                    x2={box.right}
                    y1={tick.y}
                    y2={tick.y}
                    className="stroke-chart-grid"
                  />
                  <text x={box.left - 6} y={tick.y + 4} textAnchor="end">
                    {tick.label}
                  </text>
                </g>
              ))}
              <text x={box.left - 6} y={box.barBottom - 4} textAnchor="end">
                posts
              </text>
              {chart.xLabels.map((label) => (
                <text key={label.label} x={label.x} y={box.labelY} textAnchor="middle">
                  {label.label}
                </text>
              ))}
            </g>
            {chart.bars.map((bar) => (
              <rect
                key={bar.weekStart}
                data-week={bar.weekStart}
                x={bar.x - chart.barWidth / 2}
                y={box.barBottom - bar.height}
                width={chart.barWidth}
                height={bar.height}
                rx={3}
                className="fill-chart-5/60"
              >
                <title>{`Week of ${formatShortDay(bar.weekStart)}: ${bar.posts} posts`}</title>
              </rect>
            ))}
            <path
              d={chart.line
                .map((point, index) => `${index ? "L" : "M"}${point.x} ${point.y}`)
                .join("")}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              className="stroke-chart-1"
            />
            {chart.line.map((point) => (
              <circle
                key={point.on}
                cx={point.x}
                cy={point.y}
                r={3.5}
                strokeWidth={2}
                className="fill-chart-1 stroke-card"
              >
                <title>{`${formatShortDay(point.on)}: ${formatFullCount(point.followers)} followers`}</title>
              </circle>
            ))}
            <text
              x={lastPoint.x}
              y={lastPoint.y - 9}
              textAnchor="end"
              className="fill-foreground font-medium text-[11px]"
            >
              {formatFullCount(lastPoint.followers)}
            </text>
          </svg>
          <p className="mt-auto text-muted-foreground text-xs">
            Posts per week below the line. Hover a point for the day's numbers.
          </p>
          <ChartDataTable
            caption="Followers at each snapshot"
            columns={["Day", "Followers"]}
            rows={chart.line.map((point) => ({
              id: point.on,
              cells: [formatShortDay(point.on), formatFullCount(point.followers)],
            }))}
          />
          <ChartDataTable
            caption="Posts per week"
            columns={["Week of", "Posts"]}
            rows={chart.bars.map((bar) => ({
              id: bar.weekStart,
              cells: [formatShortDay(bar.weekStart), String(bar.posts)],
            }))}
          />
        </>
      ) : (
        <ChartNote
          className="aspect-[520/200] w-full flex-1"
          notice={{
            title: historyStartsText(history.startsOn),
            description:
              history.snapshots.length === 1
                ? `One snapshot so far: ${formatCount(history.snapshots[0]?.followers)} followers. The line starts with the next listing.`
                : "Followers are kept once a day the page is listed. The line starts after two listings.",
          }}
        />
      )}
    </SectionCard>
  );
}
