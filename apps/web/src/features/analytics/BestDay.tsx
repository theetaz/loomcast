import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@loomcast/ui/components/chart";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, XAxis } from "recharts";
import { BUSY_FADE, ChartDataTable, ChartNote, useChartAnimation } from "./chart-kit";
import { formatCount, formatFullCount, plural } from "./format";
import type { WeekdayViews } from "./shape";

const TITLE = "Best day to post";
const config = {
  perPost: { label: "Median views per post", color: "var(--chart-1)" },
} satisfies ChartConfig;
const times = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/**
 * Views per post by the weekday a post went live (UTC), the best day in the accent colour and
 * the rest quiet, each bar labelled with its value.
 */
export function BestDay({ weekdays, busy }: { weekdays: WeekdayViews; busy: boolean }) {
  const animate = useChartAnimation();
  const { best, lift, rows } = weekdays;
  const data = rows;

  return (
    <SectionCard
      title={TITLE}
      note="median views per post by publish day, UTC"
      aria-busy={busy || undefined}
      className={BUSY_FADE}
      contentClassName="flex flex-col gap-3"
    >
      {best ? (
        <>
          <ChartContainer
            config={config}
            role="img"
            aria-label={`${TITLE}: ${best.name} has the highest median views per post, ${formatCount(best.perPost)}.`}
            className="aspect-auto h-(--chart-h-sm) w-full"
          >
            <BarChart data={data} margin={{ left: 0, right: 0, top: 18, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="2 4" />
              <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} />
              <ChartTooltip
                cursor={false}
                content={
                  <ChartTooltipContent
                    hideIndicator
                    labelFormatter={(_, payload) => {
                      const row = payload[0]?.payload as (typeof data)[number] | undefined;
                      return row
                        ? `${row.name} · ${plural(row.posts, "post")} on ${plural(row.dates, "date")}`
                        : "";
                    }}
                    formatter={(value) => (
                      <span className="flex w-full justify-between gap-3">
                        <span className="text-muted-foreground">Median views per post</span>
                        <span className="font-medium text-foreground tnum">
                          {value === null || value === undefined
                            ? "Too few dates"
                            : formatFullCount(Math.round(Number(value)))}
                        </span>
                      </span>
                    )}
                  />
                }
              />
              <Bar dataKey="perPost" radius={4} isAnimationActive={animate && !busy}>
                {data.map((row) => (
                  <Cell
                    key={row.day}
                    className={row.day === best.day ? "fill-chart-1" : "fill-accent"}
                  />
                ))}
                <LabelList
                  dataKey="perPost"
                  position="top"
                  offset={6}
                  className="fill-muted-foreground text-2xs"
                  formatter={(value: unknown) =>
                    typeof value === "number" && value > 0 ? formatCount(value) : ""
                  }
                />
              </Bar>
            </BarChart>
          </ChartContainer>
          <p className="text-sm text-text-2">
            <span className="font-medium text-foreground">{best.name}</span> posts get{" "}
            {lift !== null && lift >= 1.15
              ? `${times.format(lift)} times the median views per post.`
              : "the highest median views per post."}
          </p>
          <ChartDataTable
            caption="Median views per post by publish day"
            columns={["Day", "Posts", "Median views per post"]}
            rows={rows.map((row) => ({
              id: row.day,
              cells: [
                row.name,
                formatFullCount(row.posts),
                row.perPost === null
                  ? `Too few dates (${row.dates})`
                  : formatFullCount(Math.round(row.perPost)),
              ],
            }))}
          />
        </>
      ) : (
        <ChartNote
          className="h-(--chart-h-sm)"
          notice={{
            title: "Not enough data yet",
            description:
              "Comparing days needs posts with views on at least three dates of three or more weekdays. Try a longer period.",
          }}
        />
      )}
    </SectionCard>
  );
}
