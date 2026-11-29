import { type ContentProgress, PROGRESS_STEP_LABELS } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@loomcast/ui/components/chart";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { Bar, BarChart, XAxis, YAxis } from "recharts";
import { ErrorState } from "@/components/ErrorState";
import { ProgressPreview } from "./ProgressPreview";
import { StepStrip } from "./ProgressSteps";
import { progressListQueryOptions, useProgressLive } from "./queries";
import {
  inProduction,
  openProgress,
  SUMMARY_GROUPS,
  type SummaryGroupKey,
  summaryGroups,
} from "./summary";

// Ideas wait, so they sit in a quiet grey; the making steps follow the chart colours in order.
const config = {
  ideas: { label: "Ideas", color: "var(--lc-text-4)" },
  writing: { label: "Writing", color: "var(--chart-5)" },
  building: { label: "Building", color: "var(--chart-2)" },
  checks: { label: "Checks", color: "var(--chart-4)" },
  ready: { label: "Ready", color: "var(--chart-1)" },
  scheduled: { label: "Scheduled", color: "var(--chart-3)" },
} satisfies ChartConfig;

// Full class names so Tailwind finds them; the colours match the bar's.
const SWATCH: Record<SummaryGroupKey, string> = {
  ideas: "bg-text-4",
  writing: "bg-chart-5",
  building: "bg-chart-2",
  checks: "bg-chart-4",
  ready: "bg-chart-1",
  scheduled: "bg-chart-3",
};

/**
 * Production at a glance: one bar of where the open items are, the counts beside their colours,
 * and the few items being made right now. Opens the board.
 */
export function ProductionSummary({
  workspaceId,
  workspaceSlug,
}: {
  workspaceId: string;
  workspaceSlug: string;
}) {
  useProgressLive();
  const query = useQuery(progressListQueryOptions(workspaceId));
  const items = openProgress(query.data ?? []);
  const groups = summaryGroups(items);
  const shown = groups.filter((group) => group.count > 0);
  const active = inProduction(items);
  const params = { workspace: workspaceSlug };

  return (
    <SectionCard
      title="Production"
      note={query.data ? `${items.length} ${items.length === 1 ? "item" : "items"}` : undefined}
      flush
      action={
        <Button asChild variant="ghost" size="sm">
          <Link to="/w/$workspace/production" params={params}>
            Open
            <ChevronRightIcon aria-hidden="true" />
          </Link>
        </Button>
      }
    >
      {query.isPending ? (
        <SummarySkeleton />
      ) : query.isError ? (
        <ErrorState
          size="compact"
          title="Couldn't load production"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : items.length === 0 ? (
        <p className="px-(--card-pad) pb-(--card-pad) text-sm text-text-2">
          Nothing in production. Items show up here once their producer reports progress.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-4 px-(--card-pad) pb-(--card-pad)">
            <ChartContainer config={config} aria-hidden="true" className="aspect-auto h-3 w-full">
              <BarChart
                layout="vertical"
                data={[Object.fromEntries(shown.map((group) => [group.key, group.count]))]}
                margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
                barCategoryGap={0}
              >
                <XAxis type="number" hide domain={[0, "dataMax"]} />
                <YAxis type="category" hide />
                <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel />} />
                {shown.map((group, index) => (
                  <Bar
                    key={group.key}
                    dataKey={group.key}
                    stackId="stages"
                    fill={`var(--color-${group.key})`}
                    stroke="var(--card)"
                    strokeWidth={1}
                    radius={
                      shown.length === 1
                        ? 3
                        : index === 0
                          ? [3, 0, 0, 3]
                          : index === shown.length - 1
                            ? [0, 3, 3, 0]
                            : 0
                    }
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            </ChartContainer>
            <dl aria-label="Items by stage" className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
              {SUMMARY_GROUPS.map((group) => {
                const count = groups.find((entry) => entry.key === group.key)?.count ?? 0;
                return (
                  <div key={group.key} className="flex items-center gap-2 text-text-2">
                    <span
                      aria-hidden="true"
                      className={cn("size-2 rounded-xs", SWATCH[group.key])}
                    />
                    <dt>{group.label}</dt>
                    <dd className="ml-auto font-medium text-foreground tnum">{count}</dd>
                  </div>
                );
              })}
            </dl>
          </div>
          {active.length > 0 ? (
            <ul aria-label="Being made" className="flex flex-col">
              {active.map((item) => (
                <ActiveRow key={item.itemId} item={item} workspaceSlug={workspaceSlug} />
              ))}
            </ul>
          ) : null}
        </>
      )}
    </SectionCard>
  );
}

function stageNote(item: ContentProgress): string {
  const failed = item.steps.find((step) => step.status === "failed");
  if (failed) return `${PROGRESS_STEP_LABELS[failed.key]} failed`;
  const running = item.steps.find((step) => step.status === "active");
  if (running) return `${PROGRESS_STEP_LABELS[running.key]} in progress`;
  return PROGRESS_STEP_LABELS[item.stage];
}

function ActiveRow({ item, workspaceSlug }: { item: ContentProgress; workspaceSlug: string }) {
  return (
    <li className="border-divider border-t">
      <Link
        to="/w/$workspace/content/$itemId"
        params={{ workspace: workspaceSlug, itemId: item.itemId }}
        className="flex items-center gap-3 px-(--card-pad) py-3 outline-none transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="w-9 shrink-0">
          {item.previewAssetId ? (
            <ProgressPreview assetId={item.previewAssetId} title={item.title} />
          ) : (
            <span aria-hidden="true" className="block aspect-9/16 w-full rounded-sm bg-secondary" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="line-clamp-2 font-medium text-foreground text-sm leading-snug">
            {item.title}
          </span>
          <StepStrip steps={item.steps} />
          <span
            className={cn(
              "text-xs",
              item.health === "failed" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {stageNote(item)}
          </span>
        </span>
      </Link>
    </li>
  );
}

function SummarySkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-4 px-(--card-pad) pb-(--card-pad)">
      <Skeleton className="h-3 w-full rounded-sm" />
      <div className="grid grid-cols-2 gap-x-6 gap-y-2">
        {SUMMARY_GROUPS.map((group) => (
          <Skeleton key={group.key} className="h-4 w-full" />
        ))}
      </div>
    </div>
  );
}
