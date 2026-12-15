import type { ScheduledPost, Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { CalendarClockIcon, ChevronRightIcon } from "lucide-react";
import { Fragment } from "react";
import { ErrorState } from "@/components/ErrorState";
import { PlatformDot, platformLabel } from "@/features/channels/platforms";
import { cityOf } from "@/features/clocks/model";
import { ItemLink } from "@/features/content-item/ItemLink";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { formatRelative } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import { PostThumb } from "./PostThumb";
import { type TileState, type TodayTile, todayCounts, todayWindow } from "./today";

const STATE_TEXT: Record<TileState, { label: string; tone: "muted" | "warning" | "danger" }> = {
  published: { label: "Published", tone: "muted" },
  publishing: { label: "Publishing", tone: "muted" },
  scheduled: { label: "Scheduled", tone: "muted" },
  review: { label: "Needs review", tone: "warning" },
  planned: { label: "Not approved yet", tone: "warning" },
  failed: { label: "Didn't publish", tone: "danger" },
};

const TONE_CLASS = {
  muted: "text-muted-foreground",
  warning: "text-warning",
  danger: "text-destructive",
} as const;

function tileMeta(tile: TodayTile, now: number): string {
  if (tile.state === "published" && tile.dryRun) return "Dry run";
  if (tile.state === "scheduled" && Date.parse(tile.scheduledAt) > now) {
    const text = formatRelative(tile.scheduledAt, now);
    if (tile.dryRun) return `Dry run · ${text}`;
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  return STATE_TEXT[tile.state].label;
}

export interface TodayQuery {
  isPending: boolean;
  isError: boolean;
  isFetching: boolean;
  error: unknown;
  refetch: () => unknown;
}

/**
 * The day's posts as a strip of real thumbnails with their times and status, a marker at "now",
 * and the day's counts. Each tile opens the item.
 */
export function TodayCard({
  workspace,
  tiles,
  next,
  query,
}: {
  workspace: Workspace;
  tiles: readonly TodayTile[];
  next: ScheduledPost | null;
  query: TodayQuery;
}) {
  const now = useNow();
  const params = { workspace: workspace.slug };
  const counts = todayCounts(tiles);
  const window = todayWindow(tiles, now);

  return (
    <SectionCard
      title="Today"
      note={cityOf(workspace.timeZone)}
      flush
      action={
        <>
          {tiles.length > 0 ? <TodayCounts counts={counts} /> : null}
          <Button asChild variant="ghost" size="sm">
            <Link to="/w/$workspace/calendar" params={params}>
              Calendar
              <ChevronRightIcon aria-hidden="true" />
            </Link>
          </Button>
        </>
      }
    >
      {query.isPending ? (
        <TodaySkeleton />
      ) : query.isError ? (
        <ErrorState
          size="compact"
          title="Couldn't load today's posts"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : tiles.length === 0 ? (
        <NothingToday workspace={workspace} next={next} />
      ) : (
        <ScrollArea orientation="horizontal" viewportClassName="pb-2">
          <ol
            aria-label="Today's posts"
            className="flex w-max min-w-full gap-3 px-(--card-pad) pb-2"
          >
            {window.shown.map((tile, index) => (
              <Fragment key={tile.key}>
                {index === window.nowIndex ? <NowMarker /> : null}
                <Tile tile={tile} workspaceSlug={workspace.slug} now={now} />
              </Fragment>
            ))}
            {window.nowIndex === window.shown.length && window.hidden === 0 ? <NowMarker /> : null}
            {window.hidden > 0 ? (
              <li className="flex w-24 shrink-0 items-center">
                <Link
                  to="/w/$workspace/calendar"
                  params={params}
                  className="flex aspect-9/16 w-full flex-col items-center justify-center gap-1 rounded-lg border border-border border-dashed text-center text-muted-foreground text-sm outline-none transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-medium text-foreground tnum">+{window.hidden}</span>
                  more today
                </Link>
              </li>
            ) : null}
          </ol>
        </ScrollArea>
      )}
    </SectionCard>
  );
}

function TodayCounts({ counts }: { counts: ReturnType<typeof todayCounts> }) {
  const parts: { key: string; tone: StatusTone; text: string }[] = [];
  if (counts.published)
    parts.push({ key: "p", tone: "green", text: `${counts.published} published` });
  if (counts.dryRuns)
    parts.push({
      key: "d",
      tone: "amber",
      text: `${counts.dryRuns} dry ${counts.dryRuns === 1 ? "run" : "runs"}`,
    });
  if (counts.scheduled)
    parts.push({ key: "s", tone: "blue", text: `${counts.scheduled} scheduled` });
  if (counts.waiting) parts.push({ key: "w", tone: "amber", text: `${counts.waiting} waiting` });
  if (counts.failed) parts.push({ key: "f", tone: "red", text: `${counts.failed} failed` });
  return (
    <span className="hidden items-center gap-4 md:flex">
      {parts.map((part) => (
        <span key={part.key} className="flex items-center gap-1.5 text-sm text-text-2 tnum">
          <StatusDot tone={part.tone} />
          {part.text}
        </span>
      ))}
    </span>
  );
}

function NowMarker() {
  return (
    <li aria-hidden="true" className="flex w-3 shrink-0 flex-col items-center gap-2 pt-1">
      <span className="size-2 rounded-full bg-primary" />
      <span className="w-px flex-1 bg-primary/50" />
    </li>
  );
}

function Tile({
  tile,
  workspaceSlug,
  now,
}: {
  tile: TodayTile;
  workspaceSlug: string;
  now: number;
}) {
  const past = Date.parse(tile.scheduledAt) <= now;
  const state = STATE_TEXT[tile.state];
  const flagged = tile.state === "review" || tile.state === "planned" || tile.state === "failed";
  return (
    <li className="w-32 shrink-0 sm:w-36">
      <ItemLink
        itemId={tile.itemId}
        from={{ key: "overview" }}
        workspace={workspaceSlug}
        className="group flex flex-col gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-card"
      >
        <time
          dateTime={tile.scheduledAt}
          className={cn("font-semibold text-lg tnum", past ? "text-text-2" : "text-foreground")}
        >
          {tile.time}
        </time>
        <PostThumb
          preview={tile.preview}
          format={tile.format}
          className={cn(
            "w-full transition-[translate,box-shadow] duration-200 ease-out group-hover:-translate-y-0.5 group-hover:shadow-media motion-reduce:transition-none motion-reduce:group-hover:translate-y-0",
            flagged && "ring-2 ring-warning ring-offset-2 ring-offset-card",
            tile.state === "failed" && "ring-destructive",
          )}
          label={formatLabel(tile.format)}
        />
        <span className="line-clamp-2 min-h-[2lh] font-medium text-foreground text-sm leading-snug">
          {tile.title}
        </span>
        <span className="flex flex-col gap-1 text-muted-foreground text-xs">
          <span className="flex items-center gap-1.5">
            {tile.platforms.map((platform) => (
              <PlatformDot key={platform} platform={platform} />
            ))}
            <span className="sr-only">
              On {tile.platforms.map((platform) => platformLabel(platform)).join(", ")}.
            </span>
          </span>
          <span className={cn("tnum", TONE_CLASS[state.tone])}>{tileMeta(tile, now)}</span>
        </span>
      </ItemLink>
    </li>
  );
}

function NothingToday({ workspace, next }: { workspace: Workspace; next: ScheduledPost | null }) {
  const now = useNow();
  return (
    <div className="flex items-center gap-3 px-(--card-pad) pb-(--card-pad)">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground">
        <CalendarClockIcon aria-hidden="true" className="size-4" />
      </span>
      <p className="min-w-0 flex-1 text-sm text-text-2">
        Nothing is planned for today.
        {next ? (
          <>
            {" "}
            Next up{" "}
            <ItemLink
              itemId={next.itemId}
              from={{ key: "overview" }}
              workspace={workspace.slug}
              className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none"
            >
              {next.item.title}
            </ItemLink>{" "}
            <time dateTime={next.scheduledAt}>{formatRelative(next.scheduledAt, now)}</time>.
          </>
        ) : (
          " Nothing is scheduled for the coming week either."
        )}
      </p>
    </div>
  );
}

const SKELETON_KEYS = ["a", "b", "c", "d", "e"] as const;

/**
 * Placeholder tiles with the real tile's lines: a time line, the 9:16 thumbnail, a two-line title,
 * the platform dots and the meta line, each the height of the text it stands in for, so the loaded
 * row takes exactly their place.
 */
function TodaySkeleton() {
  return (
    <div aria-hidden="true" className="flex gap-3 overflow-hidden px-(--card-pad) pb-4">
      {SKELETON_KEYS.map((key) => (
        <div key={key} className="flex w-32 shrink-0 flex-col gap-2 sm:w-36">
          <div className="flex h-[1lh] items-center text-lg">
            <Skeleton className="h-4 w-12" />
          </div>
          <Skeleton className="aspect-9/16 w-full rounded-lg" />
          <div className="flex h-[2lh] flex-col justify-around text-sm leading-snug">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-3 w-20" />
          </div>
          <div className="flex flex-col gap-1 text-xs">
            <Skeleton className="size-2 rounded-full" />
            <div className="flex h-[1lh] items-center">
              <Skeleton className="h-3 w-16" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
