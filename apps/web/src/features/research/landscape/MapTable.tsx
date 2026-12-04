import type { ResearchLandscapePoint } from "@loomcast/contracts";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { cn } from "@loomcast/ui/lib/cn";
import {
  formatCount,
  formatRelevance,
  NO_VALUE,
  pageName,
  RESEARCH_PLATFORM_LABELS,
} from "../format";
import { researchPagePath } from "../links";
import { HrefLink } from "../shell/HrefLink";
import { formatMetric, MAP_METRIC_LABELS, type MapMetric, metricValue } from "./scatter";

/**
 * The map's data as a table, most relevant first: what a screen reader reads instead of the
 * bubbles, and what phones see under the map, where labels crowd. From `md` it is visually
 * hidden.
 */
export function MapTable({
  points,
  metric,
  workspaceSlug,
  className,
}: {
  points: readonly ResearchLandscapePoint[];
  metric: MapMetric;
  workspaceSlug: string;
  className?: string;
}) {
  const rows = [...points].sort(
    (a, b) =>
      (b.relevance ?? -1) - (a.relevance ?? -1) || a.page.handle.localeCompare(b.page.handle),
  );
  return (
    <div data-slot="map-table" className={cn("md:sr-only", className)}>
      <Table aria-label="Pages on the map">
        <TableHeader>
          <TableRow>
            <TableHead>Page</TableHead>
            <TableHead className="text-right">Relevance</TableHead>
            <TableHead className="text-right">{MAP_METRIC_LABELS[metric]}</TableHead>
            <TableHead className="text-right">Followers</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((point) => {
            const value = metricValue(point, metric);
            return (
              <TableRow key={point.page.id}>
                <TableCell className="min-w-36">
                  <HrefLink
                    href={researchPagePath(workspaceSlug, point.page.id)}
                    className="font-medium text-foreground hover:underline"
                  >
                    {pageName(point.page)}
                  </HrefLink>
                  <span className="block text-muted-foreground text-xs">
                    {RESEARCH_PLATFORM_LABELS[point.page.platform]}
                    {point.relevance === null ? " · not on the map yet" : ""}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatRelevance(point.relevance)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {value === null ? NO_VALUE : formatMetric(metric, value)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatCount(point.followers)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
