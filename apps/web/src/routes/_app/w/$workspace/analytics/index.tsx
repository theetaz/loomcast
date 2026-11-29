import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { AnalyticsOverview } from "@/features/analytics/AnalyticsOverview";
import { formatDay } from "@/features/analytics/format";
import { RangeToggle } from "@/features/analytics/RangeToggle";
import {
  DEFAULT_OVERVIEW_RANGE,
  OVERVIEW_RANGES,
  type OverviewRange,
  OverviewSearchSchema,
  overviewRange,
} from "@/features/analytics/range";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/analytics/")({
  validateSearch: OverviewSearchSchema,
  component: AnalyticsPage,
});

const DAY_MS = 24 * 60 * 60_000;

/** "Oct 30 to Nov 28, 2026": the range's first and last UTC day. */
function rangeDates(range: OverviewRange): string {
  const { from, to } = overviewRange(range);
  const first = Date.parse(from);
  const last = Date.parse(to) - DAY_MS;
  const sameYear = new Date(first).getUTCFullYear() === new Date(last).getUTCFullYear();
  return `${formatDay(first, !sameYear)} to ${formatDay(last, true)}`;
}

function AnalyticsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const range = search.range ?? DEFAULT_OVERVIEW_RANGE;
  const setRange = (next: OverviewRange) =>
    void navigate({
      search: { range: next === DEFAULT_OVERVIEW_RANGE ? undefined : next },
      replace: true,
    });
  return (
    <WorkspacePage title="Analytics" className="max-w-(--content-max)">
      {(workspace) => (
        <>
          <PageHeader
            title="Analytics"
            description={`How ${workspace.name}'s published videos performed, ${rangeDates(range)}.`}
            actions={<RangeToggle value={range} ranges={OVERVIEW_RANGES} onChange={setRange} />}
          />
          <AnalyticsOverview
            key={workspace.id}
            range={range}
            workspaceId={workspace.id}
            onRangeChange={setRange}
          />
        </>
      )}
    </WorkspacePage>
  );
}
