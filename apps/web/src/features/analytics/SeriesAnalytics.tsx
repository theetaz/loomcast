import type { SeriesAnalytics as SeriesData } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChartColumnBigIcon, FileQuestionIcon } from "lucide-react";
import { useMemo } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { PageHeader } from "@/components/PageHeader";
import { seriesQueryOptions } from "@/features/series/queries";
import { useCurrentWorkspace } from "@/features/workspace/current";
import { isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import type { ChartNotice } from "./chart-kit";
import { formatCount, formatFullCount, formatWatch, plural } from "./format";
import { type Kpi, KpiTiles, KpiTilesSkeleton } from "./KpiTiles";
import { PostBars } from "./PostBars";
import { seriesAnalyticsQueryOptions, useAnalyticsLive } from "./queries";
import { RangeToggle } from "./RangeToggle";
import { SERIES_RANGES, type SeriesRange, seriesRange } from "./range";
import { postBars } from "./shape";

export function seriesKpis(data: SeriesData): Kpi[] {
  const { totals } = data;
  return [
    {
      id: "posts",
      label: "Posts published",
      value: formatFullCount(totals.posts),
      detail: `${formatFullCount(totals.measuredPosts)} measured`,
    },
    {
      id: "views",
      label: "Total views",
      value: totals.measuredPosts > 0 ? formatCount(totals.views) : "—",
      detail:
        totals.measuredPosts > 0 ? `${formatFullCount(totals.views)} views` : "Not enough data yet",
    },
    {
      id: "median",
      label: "Median views per post",
      value: formatCount(totals.medianViews),
      detail: totals.medianViews === null ? "Not enough data yet" : "Latest capture of each post",
    },
    {
      id: "watch",
      label: "Average watch time",
      value: formatWatch(totals.avgWatchMs),
      detail:
        totals.avgWatchMs === null ? "No platform reported it yet" : "Per view, weighted by views",
    },
  ];
}

/** Bars need two measured posts; a single bar is a number, and the tiles already show it. */
export function barsNotice(data: SeriesData, measure: "views" | "avgWatchMs"): ChartNotice | null {
  const measured = data.posts.filter((post) => (post.metrics?.[measure] ?? null) !== null).length;
  if (measured >= 2) return null;
  if (measure === "avgWatchMs" && data.totals.measuredPosts >= 2) {
    return {
      title: "Not enough data yet",
      description: "Watch time comes from Facebook and Instagram; Threads doesn't report it.",
    };
  }
  return {
    title: "Not enough data yet",
    description: "The chart needs insights from at least two posts.",
  };
}

/**
 * One series: headline figures, views per post by publish date and average watch time per post,
 * as two charts on their own axes.
 */
export function SeriesAnalyticsPage({
  seriesId,
  range,
  onRangeChange,
}: {
  seriesId: string;
  range: SeriesRange;
  onRangeChange: (range: SeriesRange) => void;
}) {
  useAnalyticsLive();
  const workspace = useCurrentWorkspace();
  const series = useQuery(seriesQueryOptions(seriesId));
  const query = useQuery(seriesAnalyticsQueryOptions(seriesId, seriesRange(range)));
  useTitle(series.data ? `${series.data.name} analytics` : "Series analytics");
  const views = useMemo(() => postBars(query.data?.posts ?? [], "views"), [query.data]);
  const watch = useMemo(() => postBars(query.data?.posts ?? [], "avgWatchMs"), [query.data]);
  const busy = query.isPlaceholderData;

  // A series of another workspace is not found here, like any other id.
  if (
    (series.isError && isApiError(series.error, 404)) ||
    (series.data && series.data.workspaceId !== workspace.id)
  ) {
    return (
      <PageState>
        <EmptyState
          icon={FileQuestionIcon}
          title="Series not found"
          description="It may have been removed, or the link points somewhere else."
          action={
            <Button asChild variant="outline">
              <Link to="/w/$workspace/analytics" params={{ workspace: workspace.slug }}>
                Open the analytics
              </Link>
            </Button>
          }
        />
      </PageState>
    );
  }

  const data = query.data;
  return (
    <>
      <PageHeader
        title={
          series.data ? (
            series.data.name
          ) : (
            <Skeleton
              aria-label="Loading the series"
              className="inline-block h-6 w-48 align-middle"
            />
          )
        }
        description={
          <span aria-live="polite">
            Views and watch time of every post in the series
            {data ? ` · ${plural(data.totals.posts, "post")}` : ""}
          </span>
        }
        actions={
          <>
            <RangeToggle value={range} ranges={SERIES_RANGES} onChange={onRangeChange} />
            {series.data ? (
              <Button asChild variant="outline">
                <Link
                  to="/w/$workspace/series/$seriesId"
                  params={{ workspace: workspace.slug, seriesId: series.data.id }}
                >
                  Open the series
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      {query.isPending ? (
        <div aria-busy="true" className="flex flex-col gap-(--grid-gap)">
          <span className="sr-only">Loading the analytics</span>
          <KpiTilesSkeleton />
          <Skeleton className="h-(--chart-h) w-full rounded-xl" />
          <Skeleton className="h-(--chart-h) w-full rounded-xl" />
        </div>
      ) : query.isError || !data ? (
        <section className="rounded-xl bg-card shadow-card">
          <ErrorState
            title="Couldn't load the series analytics"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        </section>
      ) : data.totals.posts === 0 ? (
        <section aria-label="Analytics" className="rounded-xl bg-card shadow-card">
          <EmptyState
            icon={ChartColumnBigIcon}
            title={
              range === "all"
                ? "Nothing from this series went live yet"
                : "Nothing went live in this range"
            }
            description="Posts appear here once they are published to a connected channel."
            action={
              range !== "all" ? (
                <Button variant="outline" onClick={() => onRangeChange("all")}>
                  Show all time
                </Button>
              ) : undefined
            }
          />
        </section>
      ) : (
        <>
          <KpiTiles items={seriesKpis(data)} busy={busy} />
          <PostBars
            title="Views per post"
            note="latest views, by publish date"
            rows={views}
            measure="views"
            notice={barsNotice(data, "views")}
            busy={busy}
          />
          <PostBars
            title="Average watch time per post"
            note="per view, where the platform reports it"
            rows={watch}
            measure="avgWatchMs"
            notice={barsNotice(data, "avgWatchMs")}
            busy={busy}
          />
        </>
      )}
    </>
  );
}
