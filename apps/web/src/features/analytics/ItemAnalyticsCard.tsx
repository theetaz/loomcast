import type { ContentItemDetail, ItemAnalytics, PostAnalytics } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@loomcast/ui/components/tabs";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { ChartSplineIcon, ExternalLinkIcon, Rows3Icon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { ChartNote } from "./chart-kit";
import {
  engagementRate,
  formatCount,
  formatMetric,
  formatMoment,
  formatRate,
  formatWatch,
  METRICS,
} from "./format";
import { MetricSpark } from "./MetricSpark";
import { PLATFORM_FILL, PLATFORM_LABELS } from "./platforms";
import { itemAnalyticsQueryOptions, useAnalyticsLive } from "./queries";
import { canSpark } from "./shape";
import { openablePermalink } from "./TopPosts";

/**
 * The item page's analytics: each live post's latest insights with a sparkline per metric, when
 * they were captured, and the link to the post. Renders nothing for an item that never went live.
 */
export default function ItemAnalyticsCard({ detail }: { detail: ContentItemDetail }) {
  useAnalyticsLive();
  const query = useQuery(itemAnalyticsQueryOptions(detail.item.id));
  if (query.isPending) return <ItemAnalyticsSkeleton />;
  if (query.isError) {
    return (
      <section aria-label="Performance" className="rounded-xl bg-card shadow-card">
        <ErrorState
          size="compact"
          title="Couldn't load the analytics"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </section>
    );
  }
  if (query.data.posts.length === 0) {
    if (detail.item.state !== "published") return null;
    return (
      <CardShell subtitle={null}>
        <ChartNote
          className="mx-(--card-pad) mb-(--card-pad) h-(--chart-h-sm)"
          notice={{
            title: "No live posts to measure",
            description:
              "Insights come from posts published to a connected channel. Dry runs aren't measured.",
          }}
        />
      </CardShell>
    );
  }
  return <ItemAnalyticsView analytics={query.data} />;
}

function CardShell({
  subtitle,
  actions,
  children,
}: {
  subtitle: string | null;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby="item-analytics-title" className="rounded-xl bg-card shadow-card">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 px-(--card-pad) pt-(--card-pad) pb-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id="item-analytics-title" className="text-heading text-foreground">
            Performance
          </h2>
          {subtitle ? <p className="text-muted-foreground text-sm">{subtitle}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function ItemAnalyticsView({ analytics }: { analytics: ItemAnalytics }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<"chart" | "table">("chart");
  const selected =
    analytics.posts.find((entry) => entry.post.postId === selectedId) ?? analytics.posts[0];
  if (!selected) return null;
  const { totals } = analytics;
  const count = analytics.posts.length;
  const subtitle =
    count === 1
      ? `1 live post`
      : `${count} live posts · ${formatCount(totals.views)} views · ${formatRate(totals.engagementRate)} engagement · ${formatWatch(totals.avgWatchMs)} average watch`;

  return (
    <Tabs
      value={view}
      onValueChange={(value) => setView(value as "chart" | "table")}
      className="gap-0"
    >
      <CardShell
        subtitle={subtitle}
        actions={
          <TabsList aria-label="Show performance as">
            <TabsTrigger value="chart" className="flex-none">
              <ChartSplineIcon aria-hidden="true" />
              Chart
            </TabsTrigger>
            <TabsTrigger value="table" className="flex-none">
              <Rows3Icon aria-hidden="true" />
              Table
            </TabsTrigger>
          </TabsList>
        }
      >
        {count > 1 ? (
          <div className="px-(--card-pad) pb-3">
            <ToggleGroup
              type="single"
              aria-label="Post"
              value={selected.post.postId}
              onValueChange={(value) => {
                if (value) setSelectedId(value);
              }}
              className="max-w-full flex-wrap"
            >
              {analytics.posts.map(({ post }) => (
                <ToggleGroupItem
                  key={post.postId}
                  value={post.postId}
                  className="flex-none gap-1.5"
                >
                  <span
                    aria-hidden="true"
                    className={cn("size-2 rounded-xs", PLATFORM_FILL[post.platform])}
                  />
                  {PLATFORM_LABELS[post.platform]}
                  <span className="text-muted-foreground tnum">
                    {formatCount(post.metrics?.views ?? null)}
                  </span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        ) : null}
        <PostStatus entry={selected} />
        <TabsContent value="chart" tabIndex={-1} className="px-(--card-pad) pt-4 pb-(--card-pad)">
          <MetricTiles entry={selected} />
        </TabsContent>
        <TabsContent value="table" tabIndex={-1} className="pt-1 pb-1">
          <CapturesTable entry={selected} />
        </TabsContent>
      </CardShell>
    </Tabs>
  );
}

function PostStatus({ entry }: { entry: PostAnalytics }) {
  const { post, nextCaptureAt } = entry;
  const latest = entry.history.at(-1);
  const permalink = openablePermalink(post.permalink);
  const platform = PLATFORM_LABELS[post.platform];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-divider border-t px-(--card-pad) pt-3 text-muted-foreground text-sm">
      <span>Live since {formatMoment(post.publishedAt)}</span>
      {latest ? (
        <span>
          Captured <RelativeTime value={latest.capturedAt} format="relative" />
        </span>
      ) : null}
      {nextCaptureAt ? (
        <span>
          Next capture <RelativeTime value={nextCaptureAt} format="relative" />
        </span>
      ) : (
        <span>Final capture</span>
      )}
      {permalink ? (
        <a
          href={permalink}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto inline-flex items-center gap-1 rounded-sm text-text-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          Open on {platform}
          <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
        </a>
      ) : null}
    </div>
  );
}

function MetricTiles({ entry }: { entry: PostAnalytics }) {
  const { history, post } = entry;
  const latest = history.at(-1);
  if (!latest) {
    return (
      <ChartNote
        className="h-(--chart-h-sm)"
        notice={{
          title: "Not enough data yet",
          description: entry.nextCaptureAt
            ? `The first insights arrive ${formatMoment(entry.nextCaptureAt)}.`
            : "Insights arrive about an hour after the post goes live.",
        }}
      />
    );
  }
  const rate = engagementRate(latest);
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
      {METRICS.map(({ key, label }) => {
        const value = latest[key];
        return (
          <div key={key} className="flex min-w-0 flex-col gap-0.5">
            <dt className="truncate text-muted-foreground text-sm">{label}</dt>
            <dd className="font-semibold text-foreground text-lg tnum">
              {value === null ? (
                <span className="font-normal text-muted-foreground text-sm">Not reported</span>
              ) : (
                formatMetric(key, value)
              )}
            </dd>
            <dd>
              {value !== null && canSpark(history, key) ? (
                <MetricSpark
                  history={history}
                  metric={key}
                  label={label}
                  platform={post.platform}
                />
              ) : value !== null ? (
                <span className="flex h-(--spark-h) items-center text-muted-foreground text-xs">
                  Not enough data yet
                </span>
              ) : (
                <span className="block h-(--spark-h)" />
              )}
            </dd>
          </div>
        );
      })}
      <div className="flex min-w-0 flex-col gap-0.5">
        <dt className="truncate text-muted-foreground text-sm">Engagement rate</dt>
        <dd className="font-semibold text-foreground text-lg tnum">{formatRate(rate)}</dd>
        <dd className="flex h-(--spark-h) items-center text-muted-foreground text-xs">Per view</dd>
      </div>
    </dl>
  );
}

/** The card's table twin: every capture of the selected post, newest first. */
function CapturesTable({ entry }: { entry: PostAnalytics }) {
  if (entry.history.length === 0) {
    return (
      <p className="px-(--card-pad) pt-2 pb-(--card-pad) text-muted-foreground text-sm">
        No captures yet. Insights arrive about an hour after the post goes live.
      </p>
    );
  }
  return (
    <Table>
      <caption className="sr-only">
        {`${PLATFORM_LABELS[entry.post.platform]} insights captures`}
      </caption>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Captured</TableHead>
          {METRICS.map(({ key, label }) => (
            <TableHead key={key} className="text-right">
              {label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...entry.history].reverse().map((capture) => (
          <TableRow key={capture.capturedAt}>
            <th
              scope="row"
              className="h-(--row-h) whitespace-nowrap pl-(--card-pad) text-left font-normal text-text-2"
            >
              {formatMoment(capture.capturedAt)}
            </th>
            {METRICS.map(({ key }) => {
              const value = capture[key];
              return (
                <TableCell key={key} className="text-right tnum">
                  {value === null ? (
                    <span className="text-muted-foreground">Not reported</span>
                  ) : (
                    formatMetric(key, value, true)
                  )}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ItemAnalyticsSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col gap-3 rounded-xl bg-card p-(--card-pad) shadow-card"
    >
      <Skeleton className="h-4 w-28" />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="flex flex-col gap-1.5">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-5 w-12" />
            <Skeleton className="h-(--spark-h) w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
