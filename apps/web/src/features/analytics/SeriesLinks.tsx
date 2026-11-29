import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, ListVideoIcon } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { seriesListQueryOptions } from "@/features/library/queries";
import { useWorkspaceParam } from "@/features/workspace/current";

/** Every active series, each row opening its analytics. */
export function SeriesLinks({ workspaceId }: { workspaceId: string }) {
  const workspaceParam = useWorkspaceParam();
  const list = useQuery(seriesListQueryOptions(workspaceId));
  const shown = (list.data?.items ?? [])
    .filter((series) => series.status !== "archived")
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <SectionCard title="Series" note="views and watch time per post" flush>
      {list.isPending ? (
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 px-(--card-pad) pt-2 pb-(--card-pad)"
        >
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-52" />
        </div>
      ) : shown.length === 0 ? (
        <EmptyState
          size="compact"
          icon={ListVideoIcon}
          title="No series yet"
          description="A series groups videos of one format; its analytics show here."
        />
      ) : (
        <ul className="flex flex-col">
          {shown.map((series) => (
            <li key={series.id} className="border-divider border-t">
              <Link
                to="/w/$workspace/analytics/series/$seriesId"
                params={{ workspace: workspaceParam, seriesId: series.id }}
                className="flex h-(--row-h) items-center gap-2 px-(--card-pad) text-control outline-none transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span className="min-w-0 truncate text-foreground">{series.name}</span>
                <ChevronRightIcon
                  aria-hidden="true"
                  className="ml-auto size-3.5 shrink-0 text-muted-foreground"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
