import type { PortfolioWorkspace } from "@loomcast/contracts";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@loomcast/ui/components/chart";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { cn } from "@loomcast/ui/lib/cn";
import { Link, useNavigate } from "@tanstack/react-router";
import { Bar, BarChart, XAxis, YAxis } from "recharts";
import { ChartDataTable, ChartNote } from "@/features/analytics/chart-kit";
import { formatFullCount, plural } from "@/features/analytics/format";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";

type Stage = keyof PortfolioWorkspace["pipeline"];

/** The stages in pipeline order, with the colours the production summary uses. */
const STAGES: readonly { key: Stage; label: string; swatch: string }[] = [
  { key: "ideas", label: "Ideas", swatch: "bg-text-4" },
  { key: "inProduction", label: "In production", swatch: "bg-chart-2" },
  { key: "review", label: "In review", swatch: "bg-chart-4" },
  { key: "approved", label: "Approved", swatch: "bg-chart-1" },
  { key: "scheduled", label: "Scheduled", swatch: "bg-chart-3" },
];

const config = {
  ideas: { label: "Ideas", color: "var(--lc-text-4)" },
  inProduction: { label: "In production", color: "var(--chart-2)" },
  review: { label: "In review", color: "var(--chart-4)" },
  approved: { label: "Approved", color: "var(--chart-1)" },
  scheduled: { label: "Scheduled", color: "var(--chart-3)" },
} satisfies ChartConfig;

const total = (entry: PortfolioWorkspace) =>
  STAGES.reduce((sum, stage) => sum + entry.pipeline[stage.key], 0);

/**
 * Where every workspace's open items stand now: ideas, in production, in review, approved and
 * scheduled, one bar per workspace on a shared scale. A segment opens the page that holds those
 * items; the same places are links in the workspaces table for keyboard users.
 */
export function PortfolioPipeline({ workspaces }: { workspaces: readonly PortfolioWorkspace[] }) {
  const navigate = useNavigate();
  const active = workspaces.filter((entry) => entry.workspace.status === "active");
  const rows = active.filter((entry) => total(entry) > 0).sort((a, b) => total(b) - total(a));
  const empty = active.filter((entry) => total(entry) === 0);
  const max = Math.max(1, ...rows.map(total));
  const sums = Object.fromEntries(
    STAGES.map((stage) => [
      stage.key,
      rows.reduce((sum, entry) => sum + entry.pipeline[stage.key], 0),
    ]),
  ) as Record<Stage, number>;

  const open = (entry: PortfolioWorkspace, stage: Stage) => {
    const params = { workspace: entry.workspace.slug };
    if (stage === "ideas")
      void navigate({ to: "/w/$workspace/library", params, search: { states: "idea" } });
    else if (stage === "approved")
      void navigate({ to: "/w/$workspace/library", params, search: { states: "approved" } });
    else if (stage === "review") void navigate({ to: "/w/$workspace/approvals", params });
    else if (stage === "scheduled") void navigate({ to: "/w/$workspace/calendar", params });
    else void navigate({ to: "/w/$workspace/production", params });
  };

  return (
    <SectionCard
      title="Pipeline by workspace"
      note={`${plural(sums.ideas, "idea")} · ${formatFullCount(sums.review)} in review`}
      contentClassName="flex flex-col gap-4"
    >
      {rows.length === 0 ? (
        <ChartNote
          notice={{
            title: "Nothing in the pipeline",
            description: "New ideas and items being made show up here.",
          }}
          className="h-(--chart-h-sm)"
        />
      ) : (
        <>
          <ul aria-label="Open items by workspace" className="flex flex-col gap-3">
            {rows.map((entry) => {
              const sum = total(entry);
              return (
                <li
                  key={entry.workspace.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 @min-[36rem]/portfolio:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_3rem]"
                >
                  <Link
                    to="/w/$workspace"
                    params={{ workspace: entry.workspace.slug }}
                    className="flex min-w-0 items-center gap-2 rounded-sm text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <WorkspaceAvatar workspace={entry.workspace} className="size-5 text-2xs" />
                    <span className="truncate text-foreground">{entry.workspace.name}</span>
                  </Link>
                  <span className="text-right text-muted-foreground text-sm tnum @min-[36rem]/portfolio:order-last">
                    {formatFullCount(sum)}
                  </span>
                  <ChartContainer
                    config={config}
                    aria-hidden="true"
                    className="col-span-2 aspect-auto h-3 w-full @min-[36rem]/portfolio:col-span-1"
                  >
                    <BarChart
                      layout="vertical"
                      data={[{ name: entry.workspace.name, ...entry.pipeline }]}
                      margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
                      barCategoryGap={0}
                    >
                      <XAxis type="number" hide domain={[0, max]} />
                      <YAxis type="category" dataKey="name" hide />
                      <ChartTooltip
                        cursor={false}
                        content={<ChartTooltipContent hideLabel={false} />}
                      />
                      {STAGES.filter((stage) => entry.pipeline[stage.key] > 0).map((stage) => (
                        <Bar
                          key={stage.key}
                          dataKey={stage.key}
                          stackId="pipeline"
                          fill={`var(--color-${stage.key})`}
                          stroke="var(--card)"
                          strokeWidth={1}
                          className="cursor-pointer"
                          isAnimationActive={false}
                          onClick={() => open(entry, stage.key)}
                        />
                      ))}
                    </BarChart>
                  </ChartContainer>
                </li>
              );
            })}
          </ul>
          <ul aria-label="Stages" className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
            {STAGES.map((stage) => (
              <li key={stage.key} className="flex items-center gap-1.5">
                <span aria-hidden="true" className={cn("size-2 rounded-xs", stage.swatch)} />
                <span className="text-text-2">{stage.label}</span>
                <span className="text-muted-foreground tnum">
                  {formatFullCount(sums[stage.key])}
                </span>
              </li>
            ))}
          </ul>
          <ChartDataTable
            caption="Open items by workspace and stage"
            columns={["Workspace", ...STAGES.map((stage) => stage.label), "Total"]}
            rows={rows.map((entry) => ({
              id: entry.workspace.id,
              cells: [
                entry.workspace.name,
                ...STAGES.map((stage) => formatFullCount(entry.pipeline[stage.key])),
                formatFullCount(total(entry)),
              ],
            }))}
          />
        </>
      )}
      {empty.length > 0 ? (
        <p className="text-muted-foreground text-sm">
          {empty.map((entry) => entry.workspace.name).join(", ")}{" "}
          {empty.length === 1 ? "has" : "have"} nothing in the pipeline yet.
        </p>
      ) : null}
    </SectionCard>
  );
}
