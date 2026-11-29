import type { AnalyticsOverview as Overview } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChartColumnBigIcon } from "lucide-react";
import { useMemo } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { useWorkspaceParam } from "@/features/workspace/current";
import { BestDay } from "./BestDay";
import { ByChannel } from "./ByChannel";
import { formatCount, formatFullCount, formatRate, plural } from "./format";
import { type Kpi, KpiTiles, KpiTilesSkeleton } from "./KpiTiles";
import { overviewQueryOptions, useAnalyticsLive } from "./queries";
import { OVERVIEW_RANGES, type OverviewRange, overviewRange, previousRange } from "./range";
import { SeriesLinks } from "./SeriesLinks";
import {
  channelShares,
  interactionShares,
  percentChange,
  pointChange,
  trendSparks,
  type ViewsTrend,
  viewsTrend,
  weekdayViews,
} from "./shape";
import { TopPosts } from "./TopPosts";
import { ViewsOverTime } from "./ViewsOverTime";

/**
 * The overview's four headline figures, with the change against the period before when that
 * period has figures to compare.
 */
export function overviewKpis(
  overview: Overview,
  options: { previous?: Overview | null; trend?: Pick<ViewsTrend, "rows">; against?: string } = {},
): Kpi[] {
  const { totals } = overview;
  const previous = options.previous?.totals ?? null;
  const comparable = previous !== null && previous.measuredPosts > 0;
  const sparks = options.trend ? trendSparks(options.trend) : null;
  const waiting = totals.posts - totals.measuredPosts;
  const measured = totals.measuredPosts > 0;
  const against = options.against;
  return [
    {
      id: "views",
      label: "Total views",
      value: measured ? formatCount(totals.views) : "—",
      detail: measured ? `${formatFullCount(totals.views)} views` : "Not enough data yet",
      change: comparable && measured ? percentChange(totals.views, previous.views) : null,
      changeAgainst: against,
      spark: measured ? sparks?.views : undefined,
    },
    {
      id: "posts",
      label: "Posts published",
      value: formatFullCount(totals.posts),
      detail: waiting > 0 ? `${formatFullCount(waiting)} waiting for insights` : "All measured",
      change:
        previous !== null && previous.posts > 0
          ? percentChange(totals.posts, previous.posts)
          : null,
      changeAgainst: against,
      spark: sparks?.posts,
    },
    {
      id: "median",
      label: "Median views per post",
      value: formatCount(totals.medianViews),
      detail:
        totals.medianViews === null
          ? "Not enough data yet"
          : `Across ${plural(totals.measuredPosts, "measured post")}`,
      change: comparable ? percentChange(totals.medianViews, previous.medianViews) : null,
      changeAgainst: against,
    },
    {
      id: "engagement",
      label: "Engagement rate",
      value: formatRate(totals.engagementRate),
      detail:
        totals.engagementRate === null
          ? "Not enough data yet"
          : `${formatFullCount(totals.likes + totals.comments + totals.shares + totals.saves)} interactions`,
      change: comparable ? pointChange(totals.engagementRate, previous.engagementRate) : null,
      changeAgainst: against,
    },
  ];
}

export interface AnalyticsOverviewProps {
  range: OverviewRange;
  workspaceId: string;
  onRangeChange: (range: OverviewRange) => void;
}

/**
 * The workspace's posts that went live in a range: headline figures, views over time per
 * platform, the share per channel, the best day to post, the top posts and the series.
 */
export function AnalyticsOverview({ range, workspaceId, onRangeChange }: AnalyticsOverviewProps) {
  useAnalyticsLive();
  const workspaceParam = useWorkspaceParam();
  const bounds = overviewRange(range);
  const query = useQuery(overviewQueryOptions({ ...bounds, workspaceId }));
  const previous = useQuery(overviewQueryOptions({ ...previousRange(range), workspaceId }));
  const overview = query.data;
  const trend = useMemo(() => (overview ? viewsTrend(overview) : null), [overview]);
  const shares = useMemo(() => (overview ? channelShares(overview) : []), [overview]);
  const weekdays = useMemo(() => (overview ? weekdayViews(overview) : null), [overview]);
  const busy = query.isPlaceholderData;
  const periodLabel = OVERVIEW_RANGES[range].label.toLowerCase();
  const against = `the previous ${periodLabel.replace(/^last /, "")}`;

  if (query.isPending) return <OverviewSkeleton />;
  if (query.isError || !overview || !trend || !weekdays) {
    return (
      <section className="rounded-xl bg-card shadow-card">
        <ErrorState
          title="Couldn't load the analytics"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </section>
    );
  }
  if (overview.totals.posts === 0) {
    return (
      <section aria-label="Analytics" className="rounded-xl bg-card shadow-card">
        <EmptyState
          icon={ChartColumnBigIcon}
          title="Nothing went live in this range"
          description="Analytics follow posts once they are published to a connected channel."
          action={
            range !== "12m" ? (
              <Button variant="outline" onClick={() => onRangeChange("12m")}>
                Show the last 12 months
              </Button>
            ) : (
              <Button asChild variant="outline">
                <Link to="/w/$workspace/library" params={{ workspace: workspaceParam }}>
                  Open the library
                </Link>
              </Button>
            )
          }
        />
      </section>
    );
  }

  const previousData = previous.isPlaceholderData ? null : (previous.data ?? null);
  return (
    <>
      <KpiTiles
        items={overviewKpis(overview, { previous: previousData, trend, against })}
        busy={busy}
      />
      <div className="grid gap-(--grid-gap) xl:grid-cols-[minmax(0,1fr)_var(--rail-w)]">
        <ViewsOverTime trend={trend} measuredPosts={overview.totals.measuredPosts} busy={busy} />
        <ByChannel shares={shares} interactions={interactionShares(overview.totals)} busy={busy} />
      </div>
      <div className="grid gap-(--grid-gap) lg:grid-cols-2">
        <BestDay weekdays={weekdays} busy={busy} />
        <SeriesLinks workspaceId={workspaceId} />
      </div>
      <TopPosts posts={overview.topPosts} busy={busy} note={`by views, ${periodLabel}`} />
      <p className="text-muted-foreground text-sm">
        Live posts only; dry runs aren't measured. Views count each post's latest insights.
      </p>
    </>
  );
}

function OverviewSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-(--grid-gap)">
      <span className="sr-only">Loading the analytics</span>
      <KpiTilesSkeleton />
      <div className="grid gap-(--grid-gap) xl:grid-cols-[minmax(0,1fr)_var(--rail-w)]">
        <SkeletonCard chart="h-(--chart-h-lg)" />
        <SkeletonCard chart="h-(--chart-h-lg)" />
      </div>
      <div className="grid gap-(--grid-gap) lg:grid-cols-2">
        <SkeletonCard chart="h-(--chart-h-sm)" />
        <SkeletonCard chart="h-(--chart-h-sm)" />
      </div>
    </div>
  );
}

function SkeletonCard({ chart }: { chart: string }) {
  return (
    <SectionCard title={<Skeleton className="h-4 w-32" />} aria-hidden="true">
      <Skeleton className={`${chart} w-full`} />
    </SectionCard>
  );
}
