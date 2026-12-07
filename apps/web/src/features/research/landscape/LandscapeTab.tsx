import type { ResearchLandscapePoint, Workspace } from "@loomcast/contracts";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { useQuery } from "@tanstack/react-query";
import { MapIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { useNow } from "@/lib/use-now";
import { ideasQueryOptions } from "../ideas/queries";
import { NicheForm } from "../niche/NicheForm";
import { hasNiche } from "../niche/words";
import { researchLandscapeQueryOptions } from "../queries";
import { LandscapeMap, MapLegend } from "./LandscapeMap";
import { MapTable } from "./MapTable";
import { MAP_METRIC_LABELS, MAP_METRICS, type MapMetric, metricValue } from "./scatter";
import { ideaPageIds, TodayIdeas } from "./TodayIdeas";

/** Landscape's two columns: the map, and today's ideas at its height. Stacked under `lg`. */
export const LANDSCAPE_GRID =
  "grid items-stretch gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_22rem]";

/**
 * Research > Landscape (spec 5b): the map of pages beside today's ideas and what moved this week,
 * with the pages behind today's proven ideas marked on the map. The right card is pinned to the map card's height (absolutely filling its grid cell from `lg`), so
 * the two columns end level whatever the week holds; under `lg` it stacks below with its own
 * height. Without pages it shows the niche form (when the niche is unnamed) and the way to add
 * the first page.
 */
export function LandscapeTab({
  workspace,
  addPage,
}: {
  workspace: Pick<Workspace, "id" | "slug">;
  /** The "Add page" action of the empty state. */
  addPage?: ReactNode;
}) {
  const landscape = useQuery(researchLandscapeQueryOptions(workspace.id));
  const ideas = useQuery(ideasQueryOptions(workspace.id));
  const [metric, setMetric] = useState<MapMetric>("median_views");
  const now = useNow();

  if (landscape.data === undefined) {
    return landscape.isError ? (
      <ErrorState
        title="Couldn't load the landscape"
        error={landscape.error}
        onRetry={() => void landscape.refetch()}
        retrying={landscape.isFetching}
      />
    ) : (
      <LandscapeSkeleton />
    );
  }

  const data = landscape.data;
  const highlight = ideaPageIds(ideas.data);
  if (data.points.length === 0) {
    return (
      <div className="flex flex-col gap-(--grid-gap)">
        {hasNiche(data.niche) ? null : (
          <SectionCard
            title="Start with your niche"
            note="the anchor of every relevance score"
            className="max-w-2xl"
          >
            <NicheForm workspaceId={workspace.id} niche={data.niche} />
          </SectionCard>
        )}
        <SectionCard title="Pages" className="min-h-64">
          <EmptyState
            icon={MapIcon}
            size="compact"
            title="Add your first page"
            description="Paste a link or an @handle of a page worth learning from. A studio Mac lists its posts, the page lands on this map by relevance and reach, and its breakouts start feeding the daily ideas."
            action={addPage}
          />
        </SectionCard>
      </div>
    );
  }

  return (
    <div className={LANDSCAPE_GRID} data-slot="landscape-grid">
      <SectionCard
        title="Landscape"
        className="h-full"
        action={
          <ToggleGroup
            type="single"
            aria-label="Up the map"
            value={metric}
            onValueChange={(next) => {
              if (next) setMetric(next as MapMetric);
            }}
          >
            {MAP_METRICS.map((key) => (
              <ToggleGroupItem key={key} value={key} className="px-2.5">
                {MAP_METRIC_LABELS[key]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
        contentClassName="flex flex-col gap-3"
      >
        <LandscapeMap
          points={data.points}
          metric={metric}
          workspaceSlug={workspace.slug}
          now={now}
          highlight={highlight}
        />
        <MapLegend points={data.points} highlighted={highlight.size > 0} />
        <UnplacedNote count={data.points.length} placed={countPlaced(data.points, metric)} />
        <MapTable points={data.points} metric={metric} workspaceSlug={workspace.slug} />
      </SectionCard>
      <div className="relative min-h-80 lg:min-h-0">
        <TodayIdeas
          ideas={ideas.data}
          landscape={data}
          workspaceSlug={workspace.slug}
          className="lg:absolute lg:inset-0"
        />
      </div>
    </div>
  );
}

function countPlaced(points: readonly ResearchLandscapePoint[], metric: MapMetric): number {
  return points.filter((point) => point.relevance !== null && metricValue(point, metric) !== null)
    .length;
}

/** "2 pages aren't on the map yet: no relevance or no value for this measure." */
function UnplacedNote({ count, placed }: { count: number; placed: number }) {
  const missing = count - placed;
  return (
    <p className="min-h-[1lh] text-muted-foreground text-xs">
      {missing > 0
        ? `${missing} ${missing === 1 ? "page isn't" : "pages aren't"} on the map yet: no relevance or no value for this measure.`
        : ""}
    </p>
  );
}

/** The two columns at their real sizes while the landscape loads. */
function LandscapeSkeleton() {
  return (
    <div className={LANDSCAPE_GRID} aria-hidden="true">
      <SectionCard title="Landscape" className="h-full" contentClassName="flex flex-col gap-3">
        <Skeleton className="aspect-[4/3] w-full md:aspect-[800/440]" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </SectionCard>
      <SectionCard title="Today's ideas" className="h-full" contentClassName="flex flex-col gap-3">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-9 w-full" />
        ))}
      </SectionCard>
    </div>
  );
}
