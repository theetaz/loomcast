import type { ResearchPage, ResearchPageSchedule } from "@loomcast/contracts";
import { Heatmap, type HeatmapCell } from "@loomcast/ui/components/Heatmap";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { ClockIcon } from "lucide-react";
import { ChannelSettingsLink } from "@/features/channels/ChannelSettingsLink";
import { formatOutlier, plural, RESEARCH_PLATFORM_LABELS } from "../format";
import { researchPostsPath } from "../links";
import { HrefLink } from "../shell/HrefLink";
import { cellName, isMarked, scheduleCaption } from "./numbers";

/** The shades of the legend, the heatmap's own, from empty to busiest. */
const LEGEND = ["bg-muted", "bg-chart-1/25", "bg-chart-1/50", "bg-chart-1/75", "bg-chart-1"];

/** "Tue 18:00: 6 posts, median 1.1×", for each cell's accessible name. */
export function describeScheduleCell(
  schedule: ResearchPageSchedule,
  day: number,
  hour: number,
): string {
  const cell = schedule.cells[day]?.[hour];
  if (!cell || cell.posts === 0) return `${cellName(day, hour)}: no posts`;
  const median = cell.medianOutlier === null ? "" : `, median ${formatOutlier(cell.medianOutlier)}`;
  return `${cellName(day, hour)}: ${plural(cell.posts, "post")}${median}`;
}

/**
 * "When they post": a weekday × hour heatmap in the workspace's time zone, shade by posts, a dot
 * where the cell's posts did 2× the page's median or better, and a sentence that says it. When
 * the source gives no times, the card says so and offers the two ways to get them.
 */
export function ScheduleCard({
  page,
  schedule,
  workspaceSlug,
  className,
}: {
  page: Pick<ResearchPage, "id" | "platform">;
  schedule: ResearchPageSchedule | undefined;
  workspaceSlug: string;
  className?: string;
}) {
  const total = schedule?.cells.flat().reduce((sum, cell) => sum + cell.posts, 0) ?? 0;
  return (
    <SectionCard
      title="When they post"
      note={schedule?.hasTimes ? `${schedule.timeZone} · ${plural(total, "post")}` : undefined}
      className={cn("h-full", className)}
      contentClassName="flex flex-1 flex-col gap-3"
    >
      {schedule === undefined ? (
        <Skeleton aria-hidden="true" className="aspect-[24/8] w-full" />
      ) : schedule.hasTimes ? (
        <>
          <Heatmap
            label={`Posts by weekday and hour, ${schedule.timeZone}`}
            cells={schedule.cells.map((row) =>
              row.map((cell): HeatmapCell => ({ value: cell.posts, mark: isMarked(cell) })),
            )}
            describeCell={(_cell, day, hour) => describeScheduleCell(schedule, day, hour)}
            tickEvery={6}
          />
          <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
            <span>fewer</span>
            {LEGEND.map((shade) => (
              <span
                key={shade}
                aria-hidden="true"
                className={cn("inline-block size-3 rounded-[2px]", shade)}
              />
            ))}
            <span>more posts</span>
            <span className="ml-2 inline-flex items-center gap-1">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-foreground" />
              median 2× or better
            </span>
          </div>
          <p className="mt-auto text-pretty text-sm text-text-2">{scheduleCaption(schedule)}</p>
        </>
      ) : (
        <div
          data-slot="schedule-no-times"
          className="flex flex-1 flex-col justify-center gap-3 rounded-lg bg-muted p-4 text-sm"
        >
          <p className="flex items-center gap-2 font-medium text-foreground">
            <ClockIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            {RESEARCH_PLATFORM_LABELS[page.platform]} gave no posting times for this page.
          </p>
          <p className="text-muted-foreground">Two ways to get them:</p>
          <ol className="list-decimal space-y-1.5 pl-5 text-text-2">
            {page.platform === "instagram" ? (
              <li>
                <ChannelSettingsLink className="underline underline-offset-2 hover:text-foreground">
                  Connect an Instagram professional account
                </ChannelSettingsLink>
                : the official API lists pages with their times.
              </li>
            ) : (
              <li>Refresh the page from a studio Mac; a full listing reads the times.</li>
            )}
            <li>
              <HrefLink
                href={researchPostsPath(workspaceSlug, { pageId: page.id })}
                className="underline underline-offset-2 hover:text-foreground"
              >
                Extract its posts
              </HrefLink>
              : each extraction reads its post's time.
            </li>
          </ol>
        </div>
      )}
    </SectionCard>
  );
}
