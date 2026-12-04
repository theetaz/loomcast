import { Button } from "@loomcast/ui/components/button";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { FolderIcon, PlusIcon } from "lucide-react";
import { useEffect } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { PageHeader } from "@/components/PageHeader";
import { RangeToggle } from "@/features/analytics/RangeToggle";
import { rememberAllWorkspaces } from "@/features/workspace/home";
import { NewWorkspaceDialog } from "@/features/workspaces/NewWorkspaceDialog";
import { useNow } from "@/lib/use-now";
import { useTitle } from "@/lib/use-title";
import { type PortfolioView, summarySentence } from "./model";
import { PortfolioAttention } from "./PortfolioAttention";
import { PortfolioKpis } from "./PortfolioKpis";
import { PortfolioPerformance } from "./PortfolioPerformance";
import { PortfolioPipeline } from "./PortfolioPipeline";
import { PortfolioWorkspaces } from "./PortfolioWorkspaces";
import { PORTFOLIO_RANGES, portfolioQueryOptions, usePortfolioLive } from "./queries";

const TITLE = "All workspaces";

function NewWorkspaceButton() {
  return (
    <NewWorkspaceDialog>
      <Button>
        <PlusIcon aria-hidden="true" />
        New workspace
      </Button>
    </NewWorkspaceDialog>
  );
}

function PortfolioSkeleton() {
  const card = "flex flex-col gap-3 rounded-xl bg-card p-(--card-pad) shadow-card";
  return (
    <div aria-hidden="true" className="flex flex-col gap-(--grid-gap)">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-divider shadow-card lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="flex flex-col gap-2 bg-card p-(--card-pad)">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-7 w-16" />
            <Skeleton className="h-6 w-full" />
          </div>
        ))}
      </div>
      <div className="grid gap-(--grid-gap) @min-[58rem]/portfolio:grid-cols-[minmax(0,1fr)_var(--rail-w)]">
        <div className={card}>
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-(--chart-h-sm) w-full @min-[36rem]/portfolio:h-(--chart-h) @min-[58rem]/portfolio:h-(--chart-h-lg)" />
        </div>
        <div className={card}>
          <Skeleton className="h-5 w-32" />
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="flex flex-col gap-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-full" />
            </div>
          ))}
        </div>
      </div>
      <div className={card}>
        <Skeleton className="h-5 w-28" />
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-12 w-full" />
        ))}
      </div>
    </div>
  );
}

// The page is a size container (`@container/portfolio`): its sections switch layout on the
// content column's width, not the window's, since the sidebar takes part of the window from `md`.
// From 36rem cards go two across; from 58rem the chart gets a rail beside it and the cards become
// a table.

/**
 * "All workspaces": the dashboard of every workspace at once. Output and views in the period,
 * what is scheduled and the ideas waiting; what needs a person, grouped by workspace; each
 * workspace's performance over time; every workspace at a glance; and where their pipelines
 * stand. The period, the chart's metric and the table's order live in the address.
 */
export function PortfolioPage({
  view,
  onViewChange,
}: {
  view: PortfolioView;
  onViewChange: (change: Partial<PortfolioView>) => void;
}) {
  useTitle(TITLE);
  useEffect(() => rememberAllWorkspaces(), []);
  usePortfolioLive();
  const now = useNow();
  const query = useQuery(portfolioQueryOptions(view.range));
  const portfolio = query.data;
  const busy = query.isPlaceholderData;

  const header = (
    <PageHeader
      title={TITLE}
      description={
        portfolio ? (
          <>
            {summarySentence(portfolio.totals)}
            {query.isError ? (
              <span className="mt-1 flex flex-wrap items-center gap-x-2 text-sm">
                Couldn't refresh. Showing the figures from{" "}
                {new Date(query.dataUpdatedAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                .
                <Button variant="ghost" size="xs" onClick={() => void query.refetch()}>
                  Retry
                </Button>
              </span>
            ) : null}
          </>
        ) : query.isPending ? (
          <Skeleton className="mt-1 h-4 w-72 max-w-full" />
        ) : undefined
      }
      actions={
        <>
          <RangeToggle
            value={view.range}
            ranges={PORTFOLIO_RANGES}
            onChange={(range) => onViewChange({ range })}
          />
          <NewWorkspaceButton />
        </>
      }
    />
  );

  if (!portfolio) {
    return (
      <div className="@container/portfolio flex flex-1 flex-col gap-(--grid-gap)">
        {header}
        {query.isError ? (
          <PageState>
            <ErrorState
              title="Couldn't load the workspaces"
              error={query.error}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          </PageState>
        ) : (
          <PortfolioSkeleton />
        )}
      </div>
    );
  }

  if (portfolio.workspaces.length === 0) {
    return (
      <div className="@container/portfolio flex flex-1 flex-col gap-(--grid-gap)">
        {header}
        <PageState>
          <EmptyState
            icon={FolderIcon}
            title="No workspaces yet"
            description="Start one for each brand or series. Its channels, calendar, library and research live inside it."
            action={<NewWorkspaceButton />}
          />
        </PageState>
      </div>
    );
  }

  const noneActive = portfolio.totals.active === 0;

  return (
    <div
      className="@container/portfolio flex flex-1 flex-col gap-(--grid-gap)"
      aria-busy={busy || undefined}
    >
      {header}
      {noneActive ? (
        <EmptyState
          size="compact"
          icon={FolderIcon}
          title="No active workspaces"
          description="Every workspace is archived. Create a new one to get going again."
        />
      ) : (
        <>
          <PortfolioKpis portfolio={portfolio} range={view.range} busy={busy} />
          <div className="grid gap-(--grid-gap) @min-[58rem]/portfolio:grid-cols-[minmax(0,1fr)_var(--rail-w)]">
            {/* Needs attention comes first in reading order; on wide screens it sits in the rail,
                as tall as the chart beside it, and scrolls inside. */}
            <div className="relative flex min-h-0 min-w-0 flex-col @min-[58rem]/portfolio:col-start-2 @min-[58rem]/portfolio:row-start-1">
              <PortfolioAttention
                workspaces={portfolio.workspaces}
                now={now}
                className="flex-1 @min-[58rem]/portfolio:absolute @min-[58rem]/portfolio:inset-0"
              />
            </div>
            <div className="flex min-w-0 flex-col @min-[58rem]/portfolio:col-start-1 @min-[58rem]/portfolio:row-start-1">
              <PortfolioPerformance
                portfolio={portfolio}
                metric={view.metric}
                onMetricChange={(metric) => onViewChange({ metric })}
                busy={busy}
              />
            </div>
          </div>
        </>
      )}
      <PortfolioWorkspaces
        workspaces={portfolio.workspaces}
        view={noneActive ? { ...view, archived: true } : view}
        onViewChange={onViewChange}
        now={now}
        busy={busy}
      />
      {noneActive ? null : <PortfolioPipeline workspaces={portfolio.workspaces} />}
    </div>
  );
}
