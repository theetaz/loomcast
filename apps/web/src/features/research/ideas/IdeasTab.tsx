import {
  isActiveIdeaRunStatus,
  type ResearchIdea,
  type ResearchIdeasResponse,
  type ResearchIdeaType,
  type Workspace,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { LightbulbIcon, Loader2Icon, PlayIcon, TargetIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { NicheDialog } from "../niche/NicheLine";
import { nicheQueryOptions } from "../queries";
import { IdeaCard } from "./IdeaCard";
import { IdeaSettingsDialog } from "./IdeaSettingsDialog";
import { ideasQueryOptions, useRunIdeas } from "./queries";
import { dayLabel, IDEA_TYPE_LABELS, runStateLabel, sourceLine } from "./words";

type TypeFilter = "all" | "proven" | "trending";
type StatusFilter = "open" | "shortlisted" | "all";

/** Whether an idea passes the kind and status filters (`both` counts as either kind). */
export function passesFilters(
  idea: Pick<ResearchIdea, "type" | "status">,
  type: TypeFilter,
  status: StatusFilter,
): boolean {
  const kind: ResearchIdeaType = idea.type;
  if (type === "proven" && kind === "trending") return false;
  if (type === "trending" && kind === "proven") return false;
  if (status === "open") return idea.status !== "dismissed";
  if (status === "shortlisted") return idea.status === "shortlisted" || idea.status === "made";
  return true;
}

/**
 * The cards: the top idea wide, then the rest two to a row from `xl`. A last card alone in its row
 * spans both columns, so the grid always ends level.
 */
export function IdeaGrid({
  ideas,
  workspaceSlug,
}: {
  ideas: readonly ResearchIdea[];
  workspaceSlug: string;
}) {
  const [first, ...rest] = ideas;
  if (first === undefined) return null;
  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <IdeaCard idea={first} workspaceSlug={workspaceSlug} featured />
      {rest.length > 0 ? (
        <ul aria-label="More ideas" className="grid items-stretch gap-(--grid-gap) xl:grid-cols-2">
          {rest.map((idea, index) => (
            <li
              key={idea.id}
              className={cn(
                "flex min-w-0",
                rest.length % 2 === 1 && index === rest.length - 1 && "xl:col-span-2",
              )}
            >
              <IdeaCard idea={idea} workspaceSlug={workspaceSlug} className="w-full" />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function RunNowButton({ workspaceId, busy }: { workspaceId: string; busy: boolean }) {
  const run = useRunIdeas(workspaceId);
  const working = busy || run.isPending;
  return (
    <Button
      size="sm"
      disabled={working}
      onClick={() =>
        run.mutate(undefined, {
          onSuccess: () =>
            toast.success("Collecting today's ideas", {
              description: "This takes about a minute.",
            }),
          onError: (error) => toast.error(errorMessage(error, "Couldn't start the run.")),
        })
      }
    >
      {working ? (
        <Loader2Icon aria-hidden="true" className="animate-spin" />
      ) : (
        <PlayIcon aria-hidden="true" />
      )}
      {working ? "Running…" : "Run now"}
    </Button>
  );
}

/** The strip over the cards: the day, the run's state and sources, filters and actions. */
function RunStrip({
  data,
  workspaceId,
  day,
  onDay,
  type,
  onType,
  status,
  onStatus,
}: {
  data: ResearchIdeasResponse;
  workspaceId: string;
  day: string;
  onDay: (day: string) => void;
  type: TypeFilter;
  onType: (type: TypeFilter) => void;
  status: StatusFilter;
  onStatus: (status: StatusFilter) => void;
}) {
  const { run } = data;
  const active = run !== null && isActiveIdeaRunStatus(run.status);
  const days = data.days.some((entry) => entry.day === data.today)
    ? data.days
    : [{ day: data.today, ideas: 0 }, ...data.days];
  const sources = run
    ? [
        sourceLine("Pages", run.sources.posts),
        sourceLine("Reddit", run.sources.reddit),
        sourceLine("Hacker News", run.sources.hackernews),
      ].filter((line): line is string => line !== null)
    : [];
  const failed = run
    ? [run.sources.reddit, run.sources.hackernews].flatMap((report) =>
        report !== null && !report.ok && report.read > 0 && report.error ? [report.error] : [],
      )
    : [];
  return (
    <section
      aria-label="Today's run"
      className="flex flex-col gap-3 rounded-xl bg-card p-(--card-pad) shadow-card"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Select value={day} onValueChange={onDay}>
          <SelectTrigger aria-label="Day" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {days.map((entry) => (
              <SelectItem key={entry.day} value={entry.day}>
                {dayLabel(entry.day, data.today)} · {entry.ideas}{" "}
                {entry.ideas === 1 ? "idea" : "ideas"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup
          type="single"
          aria-label="Kind"
          value={type}
          onValueChange={(next) => {
            if (next) onType(next as TypeFilter);
          }}
        >
          <ToggleGroupItem value="all" className="px-2.5">
            All
          </ToggleGroupItem>
          <ToggleGroupItem value="proven" className="px-2.5">
            {IDEA_TYPE_LABELS.proven}
          </ToggleGroupItem>
          <ToggleGroupItem value="trending" className="px-2.5">
            {IDEA_TYPE_LABELS.trending}
          </ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup
          type="single"
          aria-label="Status"
          value={status}
          onValueChange={(next) => {
            if (next) onStatus(next as StatusFilter);
          }}
        >
          <ToggleGroupItem value="open" className="px-2.5">
            Open
          </ToggleGroupItem>
          <ToggleGroupItem value="shortlisted" className="px-2.5">
            Shortlist
          </ToggleGroupItem>
          <ToggleGroupItem value="all" className="px-2.5">
            With dismissed
          </ToggleGroupItem>
        </ToggleGroup>
        <div className="ml-auto flex items-center gap-2">
          <IdeaSettingsDialog workspaceId={workspaceId} settings={data.settings} />
          <RunNowButton workspaceId={workspaceId} busy={run?.status === "collecting"} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs tabular-nums">
        <span className="flex items-center gap-1.5 text-text-2">
          {active ? <Loader2Icon aria-hidden="true" className="size-3 animate-spin" /> : null}
          {runStateLabel(run)}
          {run?.finishedAt ? (
            <>
              {" "}
              · <RelativeTime value={run.finishedAt} format="relative" />
            </>
          ) : null}
        </span>
        {sources.map((line) => (
          <span key={line}>{line}</span>
        ))}
        {data.trackedPages > 0 ? (
          <span title={formatDateTime(data.nextRunAt)}>
            Next run <RelativeTime value={data.nextRunAt} format="relative" />
          </span>
        ) : (
          <span>Daily runs start once you track a page</span>
        )}
        <span>
          {data.settings.perDay} a day · {data.settings.windowDays} days ·{" "}
          {data.settings.outlierMin}× on {data.settings.minPages}+ pages
        </span>
      </div>
      {run?.refineNote || failed.length > 0 ? (
        <p className="text-muted-foreground text-xs">
          {[run?.refineNote, ...failed].filter(Boolean).join(" ")}
        </p>
      ) : null}
    </section>
  );
}

/** "Name your niche" over the ideas, until it is named: trending ideas are matched to it. */
function NicheCallout({ workspaceId }: { workspaceId: string }) {
  const niche = useQuery(nicheQueryOptions(workspaceId));
  return (
    <section
      aria-label="Your niche"
      className="flex flex-wrap items-center gap-3 rounded-xl bg-accent-soft p-(--card-pad)"
    >
      <TargetIcon aria-hidden="true" className="size-4 text-primary" />
      <p className="min-w-0 flex-1 text-pretty text-sm text-text-2">
        <span className="font-medium text-foreground">Name your niche to keep ideas on topic.</span>{" "}
        Trending threads are matched to its words, and proven ideas outside it are dropped. Without
        it, every science and engineering thread competes.
      </p>
      <NicheDialog workspaceId={workspaceId} niche={niche.data}>
        <Button size="sm">Name the niche</Button>
      </NicheDialog>
    </section>
  );
}

function IdeasSkeleton({ label }: { label?: string }) {
  return (
    <div className="flex flex-col gap-(--grid-gap)" aria-busy="true">
      {label ? <p className="sr-only">{label}</p> : null}
      <Skeleton className="h-56 w-full rounded-xl" />
      <div className="grid gap-(--grid-gap) xl:grid-cols-2">
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    </div>
  );
}

/** What the tab says when a day has no ideas, by why. */
function NoIdeas({
  data,
  filtered,
  addPage,
  workspaceId,
}: {
  data: ResearchIdeasResponse;
  filtered: boolean;
  addPage?: ReactNode;
  workspaceId: string;
}) {
  if (filtered) {
    return (
      <EmptyState
        icon={LightbulbIcon}
        size="compact"
        title="No ideas match these filters"
        description="Switch to All, or include dismissed ideas."
        className="rounded-xl bg-card shadow-card"
      />
    );
  }
  const today = data.day === data.today;
  if (data.run === null) {
    return (
      <EmptyState
        icon={LightbulbIcon}
        title={
          today
            ? "Today's ideas haven't been collected yet"
            : `No ideas were collected on ${dayLabel(data.day, data.today)}`
        }
        description={
          data.trackedPages === 0
            ? "Ideas come from two places: posts that broke out on several of the pages you track, and threads people are talking about on Reddit and Hacker News. Add a few pages from your niche, then run it."
            : "Every day after the run hour, Loomcast finds the topics several of your pages broke out with, adds what is trending in your niche, and ranks the best few here. Run it now to see today's."
        }
        action={
          today ? (
            <div className="flex flex-wrap justify-center gap-2">
              {data.trackedPages === 0 ? addPage : null}
              <RunNowButton workspaceId={workspaceId} busy={false} />
            </div>
          ) : null
        }
        className="rounded-xl bg-card shadow-card"
      />
    );
  }
  if (data.run.status === "failed") {
    return (
      <EmptyState
        icon={LightbulbIcon}
        title="The run could not read its sources"
        description={`${data.run.error ?? "Something went wrong."} Try again in a minute.`}
        action={today ? <RunNowButton workspaceId={workspaceId} busy={false} /> : null}
        className="rounded-xl bg-card shadow-card"
      />
    );
  }
  const { settings } = data;
  return (
    <EmptyState
      icon={LightbulbIcon}
      title="No idea cleared the bar"
      description={`Nothing broke out by ${settings.outlierMin}× on ${settings.minPages} or more of your pages in the last ${settings.windowDays} days, and nothing trending matched your niche. Widen the window or lower the bar in Settings, or add more pages.`}
      action={<IdeaSettingsDialog workspaceId={workspaceId} settings={settings} />}
      className="rounded-xl bg-card shadow-card"
    />
  );
}

/**
 * Research > Ideas: what the next breakout videos should be. Today's ranked ideas (or a past
 * day's), the run that found them, filters, and per idea its evidence and actions. Reads again
 * while the run collects or refines.
 */
export function IdeasTab({
  workspace,
  addPage,
  day: shownDay,
  onDay,
}: {
  workspace: Pick<Workspace, "id" | "slug">;
  addPage?: ReactNode;
  /** The day shown (null for today), when the page's address holds it; kept here otherwise. */
  day?: string | null;
  onDay?: (day: string | null) => void;
}) {
  const [ownDay, setOwnDay] = useState<string | null>(null);
  const day = shownDay !== undefined ? shownDay : ownDay;
  const setDay = onDay ?? setOwnDay;
  const [type, setType] = useState<TypeFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("open");
  const ideas = useQuery(ideasQueryOptions(workspace.id, day));

  if (ideas.data === undefined) {
    return ideas.isError ? (
      <ErrorState
        title="Couldn't load the ideas"
        error={ideas.error}
        onRetry={() => void ideas.refetch()}
        retrying={ideas.isFetching}
      />
    ) : (
      <IdeasSkeleton label="Loading ideas" />
    );
  }
  const data = ideas.data;
  const shown = data.ideas.filter((idea) => passesFilters(idea, type, status));
  const collecting = data.run?.status === "collecting" && data.ideas.length === 0;
  return (
    <div className="flex flex-col gap-(--grid-gap)">
      {data.nicheNamed ? null : <NicheCallout workspaceId={workspace.id} />}
      <RunStrip
        data={data}
        workspaceId={workspace.id}
        day={data.day}
        onDay={(next) => setDay(next === data.today ? null : next)}
        type={type}
        onType={setType}
        status={status}
        onStatus={setStatus}
      />
      {collecting ? (
        <IdeasSkeleton label="Collecting today's ideas" />
      ) : shown.length === 0 ? (
        <NoIdeas
          data={data}
          filtered={data.ideas.length > 0}
          addPage={addPage}
          workspaceId={workspace.id}
        />
      ) : (
        <IdeaGrid ideas={shown} workspaceSlug={workspace.slug} />
      )}
    </div>
  );
}
