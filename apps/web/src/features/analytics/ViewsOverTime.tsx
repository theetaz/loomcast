import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@loomcast/ui/components/chart";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  BUSY_FADE,
  ChartDataTable,
  ChartNote,
  type ChartNotice,
  useChartAnimation,
} from "./chart-kit";
import { formatCount, formatFullCount, plural } from "./format";
import { PLATFORM_CHART_CONFIG, PLATFORM_LABELS } from "./platforms";
import type { ViewsTrend } from "./shape";

const TITLE = "Views over time";

/** Why the trend can't be drawn yet, or null when it can. */
export function trendNotice(measuredPosts: number, trend: ViewsTrend): ChartNotice | null {
  if (measuredPosts === 0 || trend.platforms.length === 0) {
    return {
      title: "Not enough data yet",
      description:
        "Insights arrive about an hour after a post goes live, then again over its first month.",
    };
  }
  if (trend.activeBuckets < 2) {
    return {
      title: "Not enough data yet",
      description: `The trend needs posts on at least two ${trend.granularity}s in this range.`,
    };
  }
  return null;
}

function silentNote(trend: ViewsTrend): string | null {
  if (trend.silent.length === 0) return null;
  const names = trend.silent.map((platform) => PLATFORM_LABELS[platform]).join(" and ");
  return `${names} reported no views for these posts, so ${trend.silent.length === 1 ? "it isn't" : "they aren't"} drawn.`;
}

/**
 * Views of the posts that went live in each day, week or month, stacked per platform. Each
 * platform keeps its colour; the table behind the chart lists the same numbers.
 */
export function ViewsOverTime({
  trend,
  measuredPosts,
  busy,
}: {
  trend: ViewsTrend;
  measuredPosts: number;
  busy: boolean;
}) {
  const animate = useChartAnimation();
  const notice = trendNotice(measuredPosts, trend);
  const silent = silentNote(trend);
  const total = trend.rows.reduce((sum, row) => sum + row.views, 0);
  const unit = trend.granularity === "day" ? "day" : trend.granularity;

  return (
    <SectionCard
      title={TITLE}
      note={`by the ${unit} each post went live`}
      aria-busy={busy || undefined}
      className={BUSY_FADE}
      contentClassName="flex flex-col gap-3"
    >
      {notice ? (
        <ChartNote notice={notice} className="h-(--chart-h-lg)" />
      ) : (
        <>
          <ChartContainer
            config={PLATFORM_CHART_CONFIG}
            role="img"
            aria-label={`${TITLE}: ${formatFullCount(total)} views from ${plural(
              trend.rows.reduce((sum, row) => sum + row.posts, 0),
              "post",
            )}, per ${unit}, stacked by platform.`}
            className="aspect-auto h-(--chart-h-lg) w-full"
          >
            <AreaChart data={trend.rows} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="2 4" />
              <XAxis
                dataKey="tick"
                tickLine={false}
                axisLine={false}
                tickMargin={10}
                minTickGap={32}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={44}
                tickCount={5}
                tickFormatter={(value: number) => formatCount(value)}
              />
              <ChartTooltip
                cursor
                content={
                  <ChartTooltipContent
                    indicator="dot"
                    labelFormatter={(_, payload) => payload[0]?.payload?.label ?? ""}
                  />
                }
              />
              {[...trend.platforms].reverse().map((platform) => (
                <Area
                  key={platform}
                  dataKey={platform}
                  type="monotone"
                  stackId="views"
                  stroke={`var(--color-${platform})`}
                  strokeWidth={1.5}
                  fill={`var(--color-${platform})`}
                  fillOpacity={0.16}
                  isAnimationActive={animate && !busy}
                />
              ))}
              {trend.platforms.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
            </AreaChart>
          </ChartContainer>
          <ChartDataTable
            caption={`${TITLE}, per platform`}
            columns={[
              trend.granularity === "day" ? "Day" : trend.granularity === "week" ? "Week" : "Month",
              ...trend.platforms.map((platform) => PLATFORM_LABELS[platform]),
              "Posts",
            ]}
            rows={trend.rows.map((row) => ({
              id: String(row.start),
              cells: [
                row.label,
                ...trend.platforms.map((platform) => formatFullCount(row[platform] ?? 0)),
                formatFullCount(row.posts),
              ],
            }))}
          />
        </>
      )}
      {silent ? <p className="text-muted-foreground text-sm">{silent}</p> : null}
    </SectionCard>
  );
}
