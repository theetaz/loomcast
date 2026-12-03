import type { Portfolio } from "@loomcast/contracts";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@loomcast/ui/components/chart";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import {
  BUSY_FADE,
  ChartDataTable,
  ChartNote,
  type ChartNotice,
  useChartAnimation,
} from "@/features/analytics/chart-kit";
import { formatCount, formatFullCount, plural } from "@/features/analytics/format";
import {
  type ChartLine,
  chartLines,
  chartRows,
  lineTotals,
  PORTFOLIO_METRICS,
  type PortfolioMetric,
} from "./model";

const TITLE = "Performance by workspace";
const HIDDEN_KEY = "loomcast.portfolio.hidden";

function readHidden(): string[] {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(HIDDEN_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function writeHidden(labels: readonly string[]) {
  try {
    window.sessionStorage.setItem(HIDDEN_KEY, JSON.stringify(labels));
  } catch {
    // Storage can be blocked; the choice then lasts until the page closes.
  }
}

/**
 * Workspaces' lines hidden by the reader, by workspace name so they survive a change of range
 * (which can reorder the colours) and a refresh of the tab.
 */
function useHiddenLines() {
  const [hidden, setHidden] = useState<string[]>(readHidden);
  const update = (next: string[]) => {
    setHidden(next);
    writeHidden(next);
  };
  return [hidden, update] as const;
}

function notice(
  metric: PortfolioMetric,
  portfolio: Portfolio,
  lines: ChartLine[],
): ChartNotice | null {
  if (lines.length === 0 || portfolio.totals.posts === 0) {
    return {
      title: "No posts were published in this period.",
      description: "Posts that go live show up here by the day they were published.",
    };
  }
  if (metric === "views" && portfolio.totals.views === null) {
    return {
      title: "Not enough data yet",
      description:
        "Insights arrive about an hour after a post goes live, then again over its first month.",
    };
  }
  return null;
}

/**
 * Each workspace's views or posts published over the period, one line per workspace. The legend
 * shows or hides a line (the axis rescales to the lines shown, so a large workspace can be set
 * aside to read the smaller ones) and highlights it on hover or focus.
 */
export function PortfolioPerformance({
  portfolio,
  metric,
  onMetricChange,
  busy,
}: {
  portfolio: Portfolio;
  metric: PortfolioMetric;
  onMetricChange: (metric: PortfolioMetric) => void;
  busy: boolean;
}) {
  const animate = useChartAnimation();
  const [hidden, setHidden] = useHiddenLines();
  const [hovered, setHovered] = useState<string | null>(null);
  const lines = useMemo(() => chartLines(portfolio), [portfolio]);
  const rows = useMemo(() => chartRows(portfolio, lines, metric), [portfolio, lines, metric]);
  const totals = useMemo(() => lineTotals(rows, lines), [rows, lines]);
  const visible = lines.filter((line) => !hidden.includes(line.label));
  const shown = visible.length > 0 ? visible : lines;
  const config = Object.fromEntries(
    lines.map((line) => [line.key, { label: line.label, color: line.color }]),
  ) satisfies ChartConfig;
  const empty = notice(metric, portfolio, lines);
  const unit = portfolio.granularity;
  const shownTotal = shown.reduce((sum, line) => sum + (totals.get(line.key) ?? 0), 0);
  const silent = portfolio.workspaces.filter(
    (entry) => entry.workspace.status === "active" && entry.published.inRange === 0,
  );

  const toggle = (line: ChartLine) => {
    if (hidden.includes(line.label)) setHidden(hidden.filter((label) => label !== line.label));
    else if (visible.length > 1) setHidden([...hidden, line.label]);
  };

  const headline =
    metric === "views" ? (
      <>
        <span className="text-foreground tnum">{formatFullCount(portfolio.totals.views ?? 0)}</span>{" "}
        views from{" "}
        <span className="text-foreground tnum">{formatFullCount(portfolio.totals.posts)}</span>{" "}
        posts, by the {unit} each post went live
      </>
    ) : (
      <>
        <span className="text-foreground tnum">{formatFullCount(portfolio.totals.posts)}</span>{" "}
        posts published on{" "}
        <span className="text-foreground tnum">
          {plural(
            portfolio.workspaces.filter((entry) => entry.published.inRange > 0).length,
            "workspace",
          )}
        </span>
        , per {unit}
      </>
    );

  return (
    <SectionCard
      title={TITLE}
      aria-busy={busy || undefined}
      className={cn(BUSY_FADE, "flex-1")}
      contentClassName="flex flex-col gap-3"
      action={
        <ToggleGroup
          type="single"
          aria-label="Metric"
          value={metric}
          onValueChange={(next) => {
            if (next) onMetricChange(next as PortfolioMetric);
          }}
        >
          {(Object.keys(PORTFOLIO_METRICS) as PortfolioMetric[]).map((key) => (
            <ToggleGroupItem key={key} value={key} className="px-3">
              {PORTFOLIO_METRICS[key]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
    >
      {empty ? (
        <ChartNote
          notice={empty}
          className="h-(--chart-h-sm) @min-[36rem]/portfolio:h-(--chart-h) @min-[58rem]/portfolio:h-(--chart-h-lg)"
        />
      ) : (
        <>
          <p className="text-muted-foreground text-sm">{headline}</p>
          <ChartContainer
            config={config}
            role="img"
            aria-label={`${TITLE}: ${formatFullCount(shownTotal)} ${
              metric === "views" ? "views" : "posts published"
            } in the period, per ${unit}, one line per workspace.`}
            className="aspect-auto h-(--chart-h-sm) w-full @min-[36rem]/portfolio:h-(--chart-h) @min-[58rem]/portfolio:h-(--chart-h-lg)"
          >
            <LineChart
              data={rows}
              margin={{ left: 0, right: 8, top: 8, bottom: 0 }}
              onMouseLeave={() => setHovered(null)}
            >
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
                allowDecimals={false}
                tickFormatter={(value: number) => formatCount(value)}
              />
              <ChartTooltip
                cursor
                content={
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={(_, payload) => payload[0]?.payload?.label ?? ""}
                    formatter={(value, name, item) => (
                      <div className="flex w-full items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="h-0.5 w-3 shrink-0 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">
                          {config[String(name)]?.label ?? name}
                        </span>
                        <span className="font-medium text-foreground tnum">
                          {formatFullCount(Number(value))}
                        </span>
                      </div>
                    )}
                    itemSorter={(item) => -Number(item.value ?? 0)}
                  />
                }
              />
              {lines.map((line) => {
                const lineHidden = !shown.includes(line);
                const dimmed = hovered !== null && hovered !== line.key;
                return (
                  <Line
                    key={line.key}
                    dataKey={line.key}
                    name={line.key}
                    hide={lineHidden}
                    type={metric === "views" ? "monotone" : "linear"}
                    stroke={`var(--color-${line.key})`}
                    strokeWidth={hovered === line.key ? 2.5 : 1.5}
                    strokeOpacity={dimmed ? 0.25 : 1}
                    dot={false}
                    activeDot={{ r: 3 }}
                    isAnimationActive={animate && !busy}
                    onMouseEnter={() => setHovered(line.key)}
                  />
                );
              })}
            </LineChart>
          </ChartContainer>

          <ul aria-label="Workspaces in the chart" className="flex flex-wrap gap-x-1 gap-y-1">
            {lines.map((line) => {
              const on = shown.includes(line);
              const last = on && visible.length <= 1;
              return (
                <li key={line.key} className="w-full @min-[36rem]/portfolio:w-auto">
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-disabled={last || undefined}
                    title={
                      last
                        ? "At least one workspace stays on"
                        : on
                          ? "Hide this line"
                          : "Show this line"
                    }
                    onClick={() => toggle(line)}
                    onMouseEnter={() => on && setHovered(line.key)}
                    onMouseLeave={() => setHovered(null)}
                    onFocus={() => on && setHovered(line.key)}
                    onBlur={() => setHovered(null)}
                    className={cn(
                      "flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11",
                      hovered === line.key && "bg-secondary",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn("h-0.5 w-3 shrink-0 rounded-full", !on && "opacity-30")}
                      style={{ backgroundColor: line.color }}
                    />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        on ? "text-foreground" : "text-muted-foreground line-through",
                      )}
                    >
                      {line.label}
                    </span>
                    <span className="text-muted-foreground tnum">
                      {formatCount(totals.get(line.key) ?? 0)}
                    </span>
                  </button>
                </li>
              );
            })}
            {visible.length < lines.length && hidden.length > 0 ? (
              <li>
                <button
                  type="button"
                  onClick={() => setHidden([])}
                  className="flex min-h-9 items-center rounded-md px-2 text-muted-foreground text-sm outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
                >
                  Show all
                </button>
              </li>
            ) : null}
          </ul>

          <ChartDataTable
            caption={`${TITLE}, ${PORTFOLIO_METRICS[metric].toLowerCase()} per ${unit}`}
            columns={[unit === "day" ? "Day" : "Week", ...shown.map((line) => line.label), "Total"]}
            rows={rows.map((row) => ({
              id: row.start,
              cells: [
                row.label,
                ...shown.map((line) => formatFullCount(Number(row[line.key] ?? 0))),
                formatFullCount(shown.reduce((sum, line) => sum + Number(row[line.key] ?? 0), 0)),
              ],
            }))}
          />
        </>
      )}
      {silent.length > 0 && !empty ? (
        <p className="text-muted-foreground text-sm">
          Not drawn: {silent.map((entry) => entry.workspace.name).join(", ")} published nothing in
          this period.
        </p>
      ) : null}
    </SectionCard>
  );
}
