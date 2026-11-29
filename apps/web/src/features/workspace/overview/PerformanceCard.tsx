import type { AnalyticsOverview, Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Sparkline } from "@loomcast/ui/components/sparkline";
import { StatGroup, StatTile } from "@loomcast/ui/components/stat-tile";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useMemo } from "react";
import { formatCount, formatFullCount, formatRate } from "@/features/analytics/format";
import { overviewQueryOptions } from "@/features/analytics/queries";
import { rangeOfDays } from "@/features/analytics/range";
import { useNow } from "@/lib/use-now";

export const PERFORMANCE_DAYS = 30;

/**
 * Per UTC day of the range, the sum over platforms of `pick`, zero on days without posts, oldest
 * first: the line under a tile.
 */
export function dailySeries(
  overview: Pick<AnalyticsOverview, "from" | "to" | "daily">,
  pick: (day: AnalyticsOverview["daily"][number]) => number,
): number[] {
  const start = Date.parse(overview.from);
  const days = Math.max(0, Math.round((Date.parse(overview.to) - start) / 86_400_000));
  const values = new Array<number>(days).fill(0);
  for (const day of overview.daily) {
    const index = Math.round((Date.parse(`${day.date}T00:00:00Z`) - start) / 86_400_000);
    if (index >= 0 && index < days) values[index] = (values[index] ?? 0) + pick(day);
  }
  return values;
}

/**
 * The workspace's last 30 days in four figures, from the analytics overview. Left out entirely
 * until a published post has been measured, so the page never shows empty figures.
 */
export function PerformanceCard({ workspace }: { workspace: Workspace }) {
  const now = useNow();
  // Stable through a day, so the query key only changes with the date.
  const day = new Date(now).toISOString().slice(0, 10);
  const range = useMemo(() => rangeOfDays(PERFORMANCE_DAYS, Date.parse(`${day}T12:00:00Z`)), [day]);
  const query = useQuery(overviewQueryOptions({ ...range, workspaceId: workspace.id }));

  if (query.isPending) return <PerformanceSkeleton />;
  // The analytics page says what went wrong; the Overview just leaves the figures out.
  if (!query.data || query.data.totals.measuredPosts === 0) return null;

  const { totals } = query.data;
  const views = dailySeries(query.data, (entry) => entry.views);
  const posts = dailySeries(query.data, (entry) => entry.posts);

  return (
    <SectionCard
      title="Last 30 days"
      note={<span className="max-sm:hidden">Posts published in the period</span>}
      flush
      action={
        <Button asChild variant="ghost" size="sm">
          <Link to="/w/$workspace/analytics" params={{ workspace: workspace.slug }}>
            Analytics
            <ChevronRightIcon aria-hidden="true" />
          </Link>
        </Button>
      }
      contentClassName="pb-0"
    >
      <StatGroup
        aria-label="Last 30 days"
        className="rounded-none rounded-b-xl border-divider border-t shadow-none"
      >
        <StatTile
          label="Views"
          value={formatCount(totals.views)}
          title={`${formatFullCount(totals.views)} views`}
          chart={<Sparkline values={views} tone={1} />}
        />
        <StatTile label="Median views per post" value={formatCount(totals.medianViews)} />
        <StatTile label="Engagement rate" value={formatRate(totals.engagementRate)} />
        <StatTile
          label="Posts published"
          value={formatFullCount(totals.posts)}
          chart={<Sparkline values={posts} tone={5} />}
        />
      </StatGroup>
    </SectionCard>
  );
}

function PerformanceSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col gap-3 rounded-xl bg-card pt-(--card-pad) shadow-card"
    >
      <Skeleton className="mx-(--card-pad) h-5 w-28" />
      <div className="grid grid-cols-2 border-divider border-t lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="flex flex-col gap-2 p-(--card-pad)">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-7 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}
