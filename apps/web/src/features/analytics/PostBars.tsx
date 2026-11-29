import type { Platform } from "@loomcast/contracts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@loomcast/ui/components/chart";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  BUSY_FADE,
  ChartDataTable,
  ChartNote,
  type ChartNotice,
  useChartAnimation,
} from "./chart-kit";
import { formatCount, formatDay, formatFullCount, formatWatch, plural } from "./format";
import { PLATFORM_CHART_CONFIG, PLATFORM_FILL, PLATFORM_LABELS } from "./platforms";
import { barPlatforms, type PostBarRow, type PostMeasure } from "./shape";

/** A post's measure as the table and tooltip say it. */
export function postMeasureText(row: Pick<PostBarRow, "value">, measure: PostMeasure): string {
  if (row.value === null) return "Not reported";
  return measure === "views" ? `${formatFullCount(row.value)} views` : formatWatch(row.value);
}

function axisValue(measure: PostMeasure, value: number): string {
  if (measure === "views") return formatCount(value);
  return `${Math.round(value / 1000)} s`;
}

/**
 * One bar per post in publish order, coloured by its platform, with the post's title and date in
 * the tooltip. A post without the measure keeps its slot empty rather than drawing a zero.
 */
export function PostBars({
  title,
  note,
  rows,
  measure,
  notice,
  busy,
}: {
  title: string;
  note: string;
  rows: readonly PostBarRow[];
  measure: PostMeasure;
  notice: ChartNotice | null;
  busy: boolean;
}) {
  const animate = useChartAnimation();
  const platforms = barPlatforms(rows);
  const measured = rows.filter((row) => row.value !== null).length;

  return (
    <SectionCard
      title={title}
      note={note}
      aria-busy={busy || undefined}
      className={BUSY_FADE}
      contentClassName="flex flex-col gap-3"
    >
      {notice ? (
        <ChartNote notice={notice} className="h-(--chart-h)" />
      ) : (
        <>
          <ChartContainer
            config={PLATFORM_CHART_CONFIG}
            role="img"
            aria-label={`${title}: one bar per post, ${plural(measured, "post")} with a value, by publish date.`}
            className="aspect-auto h-(--chart-h) w-full"
          >
            <BarChart data={[...rows]} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="2 4" />
              <XAxis
                dataKey="key"
                tickLine={false}
                axisLine={false}
                tickMargin={10}
                minTickGap={40}
                tickFormatter={(key: string) => rows.find((row) => row.key === key)?.tick ?? ""}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={44}
                tickCount={5}
                tickFormatter={(value: number) => axisValue(measure, value)}
              />
              <ChartTooltip
                cursor={false}
                content={
                  <ChartTooltipContent
                    indicator="dot"
                    labelFormatter={(_, payload) => {
                      const row = payload[0]?.payload as PostBarRow | undefined;
                      return row
                        ? `${row.title} · ${formatDay(Date.parse(row.publishedAt), true)}`
                        : "";
                    }}
                    formatter={(_, name, item) => {
                      const row = item.payload as PostBarRow;
                      const platform = name as Platform;
                      return (
                        <span className="flex w-full items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={`size-2.5 rounded-xs ${PLATFORM_FILL[platform]}`}
                          />
                          <span className="text-muted-foreground">{PLATFORM_LABELS[platform]}</span>
                          <span className="ml-auto font-medium text-foreground tnum">
                            {postMeasureText(row, measure)}
                          </span>
                        </span>
                      );
                    }}
                  />
                }
              />
              {platforms.map((platform) => (
                <Bar
                  key={platform}
                  dataKey={platform}
                  stackId="post"
                  fill={`var(--color-${platform})`}
                  radius={[3, 3, 0, 0]}
                  maxBarSize={24}
                  isAnimationActive={animate && !busy}
                />
              ))}
              {platforms.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
            </BarChart>
          </ChartContainer>
          <ChartDataTable
            caption={title}
            columns={[
              "Post",
              "Channel",
              "Published",
              measure === "views" ? "Views" : "Average watch time",
            ]}
            rows={rows.map((row) => ({
              id: row.key,
              cells: [
                row.title,
                PLATFORM_LABELS[row.platform],
                formatDay(Date.parse(row.publishedAt), true),
                postMeasureText(row, measure),
              ],
            }))}
          />
        </>
      )}
    </SectionCard>
  );
}
