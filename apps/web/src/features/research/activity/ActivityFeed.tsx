import {
  RESEARCH_EVENT_GROUP_KEYS,
  type ResearchEvent,
  type ResearchEventGroup,
  type Workspace,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BanknoteIcon,
  CalendarClockIcon,
  CircleAlertIcon,
  FlameIcon,
  ImageIcon,
  LightbulbIcon,
  ListChecksIcon,
  type LucideIcon,
  NewspaperIcon,
  PauseIcon,
  PlayIcon,
  ScanSearchIcon,
  UserMinusIcon,
  UserPlusIcon,
} from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { devicesCapacityQueryOptions } from "@/features/devices/queries";
import { useLiveEvent, useLiveReconnect } from "@/lib/live";
import { PageAvatar } from "../pages/PageBits";
import { handleText, RESEARCH_PLATFORM_LABELS } from "../posts/format";
import { PathLink, researchIdeasHref, researchPageHref, researchPostsHref } from "../posts/links";
import { researchPagesQueryOptions } from "../queries";
import { dayLabel, EVENT_GROUP_LABELS, type EventTone, eventText, groupByDay } from "./event-words";
import {
  type EventFilters,
  NO_EVENT_FILTERS,
  researchEventKeys,
  researchEventsQueryOptions,
  storeEvent,
} from "./events";

// The activity feed: what happened to the workspace's research, in sentences, grouped by day,
// newest first. Filters by kind, page and Mac; new events arrive live at the top.

const ALL = "all";

const ICONS: Record<string, LucideIcon> = {
  page_added: UserPlusIcon,
  page_removed: UserMinusIcon,
  page_paused: PauseIcon,
  page_resumed: PlayIcon,
  page_cadence_changed: CalendarClockIcon,
  listing_done: ListChecksIcon,
  listing_failed: CircleAlertIcon,
  breakout_detected: FlameIcon,
  extraction_queued: ScanSearchIcon,
  extraction_done: ScanSearchIcon,
  extraction_failed: CircleAlertIcon,
  budget_hit: BanknoteIcon,
  thumbnails_backfilled: ImageIcon,
  ideas_generated: LightbulbIcon,
};

const TONE_MARK: Record<EventTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  good: "bg-status-green/12 text-status-green",
  warn: "bg-status-amber/14 text-status-amber",
  bad: "bg-destructive/10 text-destructive",
};

const time = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Words for each filter while it is empty, so the empty feed says what will show. */
const EMPTY_WORDS: Record<ResearchEventGroup | "all", string> = {
  all: "Pages you add, pause or remove, every listing and refresh (with the Mac or API that ran it), breakouts, extractions, budgets reached, thumbnail fetches and each day's ideas show here as they happen.",
  pages: "Pages added, paused, resumed, removed or given a new refresh cadence show here.",
  listings:
    "Each listing and refresh shows here with the Mac or official API that ran it, the new posts it found, or why it failed.",
  breakouts: "Posts that do far better than their page's median show here with their thumbnail.",
  extractions: "Extractions queued, done and failed show here, with the reason for a failure.",
  budgets: "A daily listings or extractions cap reached, or a full frames budget, shows here.",
  media: "Thumbnail and profile picture fetches show their progress here.",
  ideas:
    "Each day's ideas show here once they are ranked, and again once a studio Mac refines them.",
};

export function ActivityFeed({ workspace }: { workspace: Pick<Workspace, "id" | "slug"> }) {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<EventFilters>(NO_EVENT_FILTERS);
  const feed = useInfiniteQuery(researchEventsQueryOptions(workspace.id, filters));
  const pages = useQuery(researchPagesQueryOptions(workspace.id));
  const capacity = useQuery(devicesCapacityQueryOptions());
  const events = feed.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = filters.group !== null || filters.pageId !== null || filters.deviceId !== null;

  useLiveEvent("research.event.created", ({ payload: { event } }) => {
    if (event.workspaceId === workspace.id) storeEvent(queryClient, event);
  });
  useLiveReconnect(() => {
    void queryClient.invalidateQueries({ queryKey: researchEventKeys.feeds(workspace.id) });
  });

  const days = groupByDay(events);

  return (
    <SectionCard
      title="Feed"
      note="what happened, newest first"
      flush
      contentClassName="flex flex-col"
      data-slot="activity-feed"
    >
      <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-divider border-b px-(--card-pad) pb-3">
        <legend className="sr-only">Filter the feed</legend>
        <FeedSelect
          label="Kind"
          value={filters.group ?? ALL}
          onChange={(value) =>
            setFilters((current) => ({
              ...current,
              group: value === ALL ? null : (value as ResearchEventGroup),
            }))
          }
          options={RESEARCH_EVENT_GROUP_KEYS.map((group) => ({
            value: group,
            label: EVENT_GROUP_LABELS[group],
          }))}
        />
        <FeedSelect
          label="Page"
          value={filters.pageId ?? ALL}
          onChange={(value) =>
            setFilters((current) => ({ ...current, pageId: value === ALL ? null : value }))
          }
          options={(pages.data?.items ?? []).map((page) => ({
            value: page.id,
            label: `${handleText(page.handle, page.platform)} · ${RESEARCH_PLATFORM_LABELS[page.platform]}`,
          }))}
        />
        <FeedSelect
          label="Mac"
          value={filters.deviceId ?? ALL}
          onChange={(value) =>
            setFilters((current) => ({ ...current, deviceId: value === ALL ? null : value }))
          }
          options={(capacity.data?.devices ?? []).map((device) => ({
            value: device.id,
            label: device.name,
          }))}
        />
      </fieldset>

      {feed.data === undefined ? (
        feed.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load the feed"
            error={feed.error}
            onRetry={() => void feed.refetch()}
            retrying={feed.isFetching}
          />
        ) : (
          <FeedSkeleton />
        )
      ) : events.length === 0 ? (
        <EmptyState
          icon={NewspaperIcon}
          size="compact"
          title={filtered ? "Nothing matches yet" : "Nothing has happened yet"}
          description={
            filtered && (filters.pageId || filters.deviceId)
              ? "Nothing with these filters yet. Change them to see other events."
              : EMPTY_WORDS[filters.group ?? "all"]
          }
        />
      ) : (
        <div className="flex flex-col">
          {days.map((day) => (
            <section key={day.key} aria-label={dayLabel(day.at)} className="flex flex-col">
              <h3 className="sticky top-0 z-1 border-divider border-b bg-card/95 px-(--card-pad) py-2 font-medium text-muted-foreground text-xs backdrop-blur">
                {dayLabel(day.at)}
              </h3>
              <ol className="flex flex-col">
                {day.events.map((event) => (
                  <EventRow key={event.id} event={event} workspaceSlug={workspace.slug} />
                ))}
              </ol>
            </section>
          ))}
          {feed.hasNextPage ? (
            <div className="flex justify-center px-(--card-pad) pt-3">
              <Button
                variant="outline"
                size="sm"
                disabled={feed.isFetchingNextPage}
                onClick={() => void feed.fetchNextPage()}
              >
                <ButtonLabel labels={["Show older", "Loading…"]}>
                  {feed.isFetchingNextPage ? "Loading…" : "Show older"}
                </ButtonLabel>
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </SectionCard>
  );
}

function EventRow({ event, workspaceSlug }: { event: ResearchEvent; workspaceSlug: string }) {
  const words = eventText(event);
  const Icon = ICONS[event.kind] ?? NewspaperIcon;
  const thumb = event.post?.thumbnailUrl ?? null;
  const ideasDay =
    event.kind === "ideas_generated" && typeof event.data.day === "string" ? event.data.day : null;
  return (
    <li
      data-event-kind={event.kind}
      className="flex items-start gap-3 border-divider border-b px-(--card-pad) py-3 last:border-b-0"
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full",
          TONE_MARK[words.tone],
        )}
      >
        <Icon className="size-3.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-pretty text-foreground text-sm">{words.text}</p>
        {words.detail ? (
          <p className="line-clamp-2 text-pretty break-words text-muted-foreground text-small">
            {words.detail}
          </p>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
          <time dateTime={event.at} title={new Date(event.at).toLocaleString()}>
            {time.format(new Date(event.at))}
          </time>
          <span aria-hidden="true">·</span>
          <RelativeTime value={event.at} format="relative" />
          {event.page?.id ? (
            <>
              <span aria-hidden="true">·</span>
              <PathLink
                href={researchPageHref(workspaceSlug, event.page.id)}
                className="inline-flex min-w-0 items-center gap-1.5 rounded-sm text-text-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                <PageAvatar page={event.page} className="size-4 text-[0.5rem]" />
                <span className="truncate">{event.page.displayName ?? event.page.handle}</span>
              </PathLink>
            </>
          ) : null}
          {ideasDay ? (
            <>
              <span aria-hidden="true">·</span>
              <PathLink
                href={researchIdeasHref(workspaceSlug, ideasDay)}
                className="inline-flex items-center gap-1 rounded-sm text-text-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                <LightbulbIcon aria-hidden="true" className="size-3" />
                See the ideas
              </PathLink>
            </>
          ) : null}
        </p>
      </div>
      {event.post ? (
        <PathLink
          href={`${researchPostsHref(workspaceSlug)}?post=${encodeURIComponent(event.post.id)}`}
          aria-label="Open the post"
          className="relative flex aspect-[4/5] w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-12"
        >
          {thumb ? (
            <img
              src={thumb}
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 size-full object-cover"
            />
          ) : (
            <ImageIcon aria-hidden="true" className="size-4" />
          )}
        </PathLink>
      ) : null}
    </li>
  );
}

function FeedSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label} className="min-w-36 max-w-full">
        <span className="text-muted-foreground">{label}:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function FeedSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3 px-(--card-pad) py-3">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-start gap-3">
          <Skeleton className="size-7 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}
