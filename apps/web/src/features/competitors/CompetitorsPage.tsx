import type { Competitor, Workspace } from "@loomcast/contracts";
import { buttonVariants } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileTextIcon, TelescopeIcon } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { RelativeTime } from "@/components/RelativeTime";
import { PlatformTile, platformLabel } from "@/features/channels/platforms";
import { AddCompetitorForm } from "./AddCompetitorForm";
import { competitorsQueryOptions } from "./queries";
import { accountFacts, competitorLabel, competitorName, ScanStatusPill } from "./status";

/** The Competitors tab: the profiles the workspace follows, and a way to follow another. */
export function CompetitorsPage({
  workspace,
  workspaceParam,
}: {
  workspace: Workspace;
  workspaceParam: string;
}) {
  const query = useQuery(competitorsQueryOptions(workspace.id));
  const competitors = query.data?.items ?? [];

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <PageHeader
        title="Competitors"
        description="Profiles worth learning from. A scan analyses their most popular videos and writes a report to the knowledge base."
      />

      {workspace.status === "active" ? <AddCompetitorForm workspaceId={workspace.id} /> : null}

      <SectionCard
        title="Following"
        note={
          query.isSuccess ? <span className="tabular-nums">{competitors.length}</span> : undefined
        }
        aria-busy={query.isPending || undefined}
        flush
      >
        {query.isPending ? (
          <CompetitorRowsSkeleton />
        ) : query.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load the competitors"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : competitors.length === 0 ? (
          <EmptyState
            size="compact"
            icon={TelescopeIcon}
            title="No competitors yet"
            description="Add a profile above to see which of its videos work best, and why."
          />
        ) : (
          <ul aria-label="Followed competitors">
            {competitors.map((competitor) => (
              <CompetitorRow
                key={competitor.id}
                competitor={competitor}
                workspaceParam={workspaceParam}
              />
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

function CompetitorRow({
  competitor,
  workspaceParam,
}: {
  competitor: Competitor;
  workspaceParam: string;
}) {
  const facts = accountFacts(competitor.account);
  const scan = competitor.latestScan;
  return (
    <li
      aria-label={competitorLabel(competitor)}
      className="flex items-center gap-3 border-divider border-t px-(--card-pad) py-3"
    >
      <PlatformTile platform={competitor.platform} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link
          to="/w/$workspace/competitors/$competitorId"
          params={{ workspace: workspaceParam, competitorId: competitor.id }}
          className={cn(
            "min-w-0 truncate rounded-sm font-medium text-body text-foreground outline-none",
            "hover:underline focus-visible:ring-2 focus-visible:ring-ring underline-offset-2",
          )}
        >
          {competitorName(competitor)}
        </Link>
        <p className="min-w-0 truncate text-small text-muted-foreground">
          {[platformLabel(competitor.platform), competitor.account.displayName, ...facts]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        {scan ? (
          <span className="flex items-center gap-2">
            <span className="sr-only">Latest scan:</span>
            <ScanStatusPill status={scan.status} />
            <RelativeTime
              value={scan.createdAt}
              className="hidden w-14 text-right text-muted-foreground text-sm tabular-nums sm:inline"
            />
          </span>
        ) : (
          <span className="text-small text-muted-foreground">Not scanned</span>
        )}
        {competitor.latestReportEntryId ? (
          <Link
            to="/w/$workspace/kb/$entryId"
            params={{ workspace: workspaceParam, entryId: competitor.latestReportEntryId }}
            aria-label={`Report on ${competitorName(competitor)}`}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            <FileTextIcon aria-hidden="true" />
            Report
          </Link>
        ) : null}
      </div>
    </li>
  );
}

const SKELETON_WIDTHS = ["w-1/3", "w-2/5", "w-1/4"];

function CompetitorRowsSkeleton() {
  return (
    <div aria-hidden="true">
      {SKELETON_WIDTHS.map((width) => (
        <div
          key={width}
          className="flex items-center gap-3 border-divider border-t px-(--card-pad) py-3"
        >
          <Skeleton className="size-8 rounded-md" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className={cn("h-3", width)} />
            <Skeleton className="h-2.5 w-40" />
          </div>
          <Skeleton className="h-3 w-16" />
        </div>
      ))}
    </div>
  );
}
