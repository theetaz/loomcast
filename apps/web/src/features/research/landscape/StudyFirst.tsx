import type { ResearchLandscape, ResearchWeekChange } from "@loomcast/contracts";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { cn } from "@loomcast/ui/lib/cn";
import { formatRelative } from "@/lib/format";
import {
  formatCount,
  formatOutlier,
  formatPerWeek,
  formatRelevance,
  pageLabel,
  pageName,
  RESEARCH_PLATFORM_BG,
} from "../format";
import { researchPagePath, researchPostPath } from "../links";
import { HrefLink } from "../shell/HrefLink";

type StudyFirstRow = ResearchLandscape["studyFirst"][number];

/**
 * "Relevance 92 · median 801K · breakout 3 days ago". A row carries its score, not its
 * relevance; the map's point of the same page has it.
 */
export function studyFirstLine(row: StudyFirstRow, relevance: number | null, now: number): string {
  return [
    `Relevance ${formatRelevance(relevance)}`,
    row.page.medianViews === null ? null : `median ${formatCount(row.page.medianViews)}`,
    row.lastBreakout?.postedAt
      ? `breakout ${formatRelative(row.lastBreakout.postedAt, now)}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What moved, as a sentence: "@animagraffs +90K followers in 7 days". */
export function weekChangeText(change: ResearchWeekChange): string {
  const name = pageName(change.page);
  switch (change.kind) {
    case "breakout":
      return change.post
        ? `New breakout on ${name}: ${formatOutlier(change.post.outlierScore)} its median`
        : `New breakout on ${name}`;
    case "followers": {
      if (change.before === null || change.after === null) return `${name} gained followers`;
      const delta = change.after - change.before;
      return `${name} ${delta >= 0 ? "+" : "−"}${formatCount(Math.abs(delta))} followers in 7 days`;
    }
    case "cadence":
      return change.before === null || change.after === null
        ? `${name} changed how often it posts`
        : `${name} went from ${formatPerWeek(change.before)} to ${formatPerWeek(change.after)} posts a week`;
  }
}

/**
 * The right column of Landscape: "Study first", the top pages by relevance × reach with their
 * last breakout, then "This week": new breakouts and pages whose cadence or followers moved. The
 * card stretches to the map's height (`h-full`); the week's list takes the rest and scrolls.
 */
export function StudyFirst({
  landscape,
  workspaceSlug,
  now,
  className,
}: {
  landscape: ResearchLandscape;
  workspaceSlug: string;
  now: number;
  className?: string;
}) {
  const relevance = new Map(landscape.points.map((point) => [point.page.id, point.relevance]));
  return (
    <SectionCard
      title="Study first"
      note="relevance × reach"
      className={cn("h-full", className)}
      contentClassName="flex min-h-0 flex-1 flex-col gap-4"
    >
      {landscape.studyFirst.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Pages show here once they have relevance and views.
        </p>
      ) : (
        <ol aria-label="Study first" className="flex flex-col gap-3">
          {landscape.studyFirst.map((row) => (
            <li key={row.page.id} className="flex min-w-0 items-start gap-2.5">
              <span
                aria-hidden="true"
                className={cn(
                  "mt-1.5 size-2 shrink-0 rounded-full",
                  RESEARCH_PLATFORM_BG[row.page.platform],
                )}
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <HrefLink
                  href={researchPagePath(workspaceSlug, row.page.id)}
                  aria-label={pageLabel(row.page)}
                  className="truncate font-medium text-foreground text-sm hover:underline"
                >
                  {pageName(row.page)}
                </HrefLink>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {studyFirstLine(row, relevance.get(row.page.id) ?? null, now)}
                </span>
              </div>
              {row.lastBreakout ? (
                <HrefLink
                  href={researchPostPath(workspaceSlug, row.lastBreakout.id)}
                  aria-label={`Last breakout of ${pageName(row.page)}, ${formatOutlier(row.lastBreakout.outlierScore)} its median`}
                  className="shrink-0 rounded-sm bg-accent-soft px-1.5 py-0.5 font-medium text-foreground text-xs tabular-nums hover:underline"
                >
                  {formatOutlier(row.lastBreakout.outlierScore)}
                </HrefLink>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      <ThisWeek landscape={landscape} workspaceSlug={workspaceSlug} />
    </SectionCard>
  );
}

/**
 * "This week": new breakouts and pages whose cadence or followers moved, newest first. It takes
 * the rest of its card's height and scrolls.
 */
export function ThisWeek({
  landscape,
  workspaceSlug,
  title = "This week",
}: {
  landscape: Pick<ResearchLandscape, "thisWeek">;
  workspaceSlug: string;
  title?: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 border-divider border-t pt-3">
      <h3 className="text-muted-foreground text-xs">{title}</h3>
      {landscape.thisWeek.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nothing moved this week: new breakouts, follower jumps and cadence changes of your pages
          show here.
        </p>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <ul aria-label="This week" className="flex flex-col gap-2 text-sm">
            {landscape.thisWeek.map((change) => (
              <li
                key={`${change.kind}-${change.page.id}-${change.at}`}
                className="text-pretty text-text-2"
              >
                {change.kind === "breakout" && change.post ? (
                  <HrefLink
                    href={researchPostPath(workspaceSlug, change.post.id)}
                    className="hover:underline"
                  >
                    {weekChangeText(change)}
                  </HrefLink>
                ) : (
                  weekChangeText(change)
                )}
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
    </div>
  );
}
