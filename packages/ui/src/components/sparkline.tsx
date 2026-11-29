import { type ChartConfig, ChartContainer } from "@loomcast/ui/components/chart";
import { cn } from "@loomcast/ui/lib/cn";
import * as React from "react";
import { Area, AreaChart } from "recharts";

const config = { value: { label: "Value", color: "var(--chart-1)" } } satisfies ChartConfig;

/**
 * A shadcn area chart stripped to its line, for a StatTile. Decorative: the tile states the
 * figure, so the sparkline is hidden from assistive technology. `tone` picks a theme chart
 * colour (1–5).
 */
function Sparkline({
  values,
  tone = 1,
  className,
}: {
  values: readonly number[];
  tone?: 1 | 2 | 3 | 4 | 5;
  className?: string;
}) {
  const gradientId = `spark-${React.useId().replace(/:/g, "")}`;
  const data = values.map((value, index) => ({ index, value }));
  const color = `var(--chart-${tone})`;

  return (
    <ChartContainer
      config={{ value: { ...config.value, color } }}
      aria-hidden="true"
      className={cn("aspect-auto h-(--spark-h) w-full", className)}
    >
      <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--color-value)" stopOpacity={0.22} />
            <stop offset="95%" stopColor="var(--color-value)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area
          dataKey="value"
          type="monotone"
          stroke="var(--color-value)"
          strokeWidth={1.5}
          fill={`url(#${gradientId})`}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}

export { Sparkline };
