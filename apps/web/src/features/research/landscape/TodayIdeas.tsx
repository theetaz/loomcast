import type { ResearchIdeasResponse, ResearchLandscape } from "@loomcast/contracts";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { IdeaTypeBadge } from "../ideas/IdeaCard";
import { ideaNumbers } from "../ideas/words";
import { researchTabPath } from "../links";
import { HrefLink } from "../shell/HrefLink";
import { ThisWeek } from "./StudyFirst";

/** The open ideas of today the panel lists, best first. */
export const PANEL_IDEAS = 5;

/**
 * The right column of Landscape: today's best ideas (each linking to the Ideas tab), then what
 * moved this week. The card stretches to the map's height (`h-full`) and its content scrolls
 * inside it, so the two columns end level.
 */
export function TodayIdeas({
  ideas,
  landscape,
  workspaceSlug,
  className,
}: {
  ideas: ResearchIdeasResponse | undefined;
  landscape: ResearchLandscape;
  workspaceSlug: string;
  className?: string;
}) {
  const open = (ideas?.ideas ?? [])
    .filter((idea) => idea.status !== "dismissed")
    .slice(0, PANEL_IDEAS);
  const ideasPath = researchTabPath(workspaceSlug, "ideas");
  return (
    <SectionCard
      title="Today's ideas"
      action={
        <HrefLink href={ideasPath} className="text-primary text-sm hover:underline">
          All ideas
        </HrefLink>
      }
      className={cn("h-full", className)}
      contentClassName="flex min-h-0 flex-1 flex-col"
    >
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-4">
          {ideas === undefined ? (
            <div aria-hidden="true" className="flex flex-col gap-3">
              {Array.from({ length: 3 }, (_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          ) : open.length === 0 ? (
            <p className="text-pretty text-muted-foreground text-sm">
              {ideas.run === null
                ? "Today's ideas show here after the daily run: topics several of your pages broke out with, and what is trending in your niche."
                : "No idea cleared the bar today."}{" "}
              <HrefLink href={ideasPath} className="text-primary hover:underline">
                {ideas.run === null ? "Run it now" : "See why"}
              </HrefLink>
            </p>
          ) : (
            <ol aria-label="Today's ideas" className="flex flex-col gap-3">
              {open.map((idea) => (
                <li key={idea.id} className="flex min-w-0 items-start gap-2.5">
                  <span className="mt-0.5 w-5 shrink-0 text-muted-foreground text-xs tabular-nums">
                    #{idea.rank}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <HrefLink
                      href={ideasPath}
                      className="line-clamp-2 font-medium text-foreground text-sm hover:underline"
                    >
                      {idea.title}
                    </HrefLink>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs tabular-nums">
                      <IdeaTypeBadge type={idea.type} />
                      {ideaNumbers(idea).slice(0, 2).join(" · ")}
                    </span>
                  </div>
                  <span className="shrink-0 font-semibold text-foreground text-sm tabular-nums">
                    {Math.round(idea.score)}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <ThisWeek
            landscape={landscape}
            workspaceSlug={workspaceSlug}
            title="What moved this week"
          />
        </div>
      </ScrollArea>
    </SectionCard>
  );
}

/** Pages whose posts are evidence of today's proven ideas, for the map's highlight. */
export function ideaPageIds(ideas: ResearchIdeasResponse | undefined): Set<string> {
  const ids = new Set<string>();
  for (const idea of ideas?.ideas ?? []) {
    if (idea.status === "dismissed" || idea.type === "trending") continue;
    for (const item of idea.evidence) if (item.kind === "post") ids.add(item.pageId);
  }
  return ids;
}
