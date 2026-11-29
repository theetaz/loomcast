import type { Platform, PostMetrics } from "@loomcast/contracts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@loomcast/ui/components/chart";
import { useId } from "react";
import { Area, AreaChart, YAxis } from "recharts";
import { ChartDataTable, useChartAnimation } from "./chart-kit";
import { formatMetric, formatMoment, type MetricKey } from "./format";
import { platformColor } from "./platforms";

interface SparkRow {
  capturedAt: string;
  value: number | null;
}

/** A metric across a post's captures, oldest first; captures that don't report it stay empty. */
export function captureSeries(history: readonly PostMetrics[], metric: MetricKey): SparkRow[] {
  return history.map((capture) => ({ capturedAt: capture.capturedAt, value: capture[metric] }));
}

/**
 * One metric over a post's captures as a small shadcn area chart in the platform's colour, with a
 * tooltip per capture and a hidden table of the same values.
 */
export function MetricSpark({
  history,
  metric,
  label,
  platform,
}: {
  history: readonly PostMetrics[];
  metric: MetricKey;
  label: string;
  platform: Platform;
}) {
  const animate = useChartAnimation();
  const gradientId = `spark-${useId().replace(/:/g, "")}`;
  const data = captureSeries(history, metric);
  const config = { value: { label, color: platformColor(platform) } };

  return (
    <>
      <ChartContainer
        config={config}
        role="img"
        aria-label={`${label} over ${data.length} captures`}
        className="aspect-auto h-(--spark-h) w-full"
      >
        <AreaChart data={data} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--color-value)" stopOpacity={0.22} />
              <stop offset="95%" stopColor="var(--color-value)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide domain={[0, "dataMax"]} />
          <ChartTooltip
            cursor={false}
            content={
              <ChartTooltipContent
                indicator="dot"
                labelFormatter={(_, payload) => {
                  const row = payload[0]?.payload as SparkRow | undefined;
                  return row ? formatMoment(row.capturedAt) : "";
                }}
                formatter={(value) => (
                  <span className="flex w-full justify-between gap-3">
                    <span className="text-muted-foreground">{label}</span>
                    <span className="font-medium text-foreground tnum">
                      {formatMetric(metric, Number(value), true)}
                    </span>
                  </span>
                )}
              />
            }
          />
          <Area
            dataKey="value"
            type="monotone"
            stroke="var(--color-value)"
            strokeWidth={1.5}
            fill={`url(#${gradientId})`}
            connectNulls
            isAnimationActive={animate}
          />
        </AreaChart>
      </ChartContainer>
      <ChartDataTable
        caption={`${label} by capture`}
        columns={["Capture time", label]}
        rows={data.map((row) => ({
          id: row.capturedAt,
          cells: [
            formatMoment(row.capturedAt),
            row.value === null ? "Not reported" : formatMetric(metric, row.value, true),
          ],
        }))}
      />
    </>
  );
}
