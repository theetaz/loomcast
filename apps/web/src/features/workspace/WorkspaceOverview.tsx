import { toLocalDateTime, type Workspace } from "@loomcast/contracts";
import { Badge } from "@loomcast/ui/components/badge";
import { Button } from "@loomcast/ui/components/button";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { SlidersHorizontalIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { PageHeader } from "@/components/PageHeader";
import { RelativeTime } from "@/components/RelativeTime";
import { approvalsQueryOptions, useApprovalsLive } from "@/features/approvals/queries";
import { useMe } from "@/features/auth/queries";
import { calendarQueryKey, calendarQueryOptions } from "@/features/calendar/queries";
import { useCalendarLive } from "@/features/calendar/use-calendar-live";
import { channelsQueryOptions, publisherStatusQueryOptions } from "@/features/channels/queries";
import { conversationsQueryOptions } from "@/features/conversation/queries";
import { devicesQueryOptions } from "@/features/devices/queries";
import { kbListQueryOptions, kbTagsQueryOptions } from "@/features/kb/queries";
import { ProductionSummary } from "@/features/production/ProductionSummary";
import { progressListQueryOptions } from "@/features/production/queries";
import { useNow } from "@/lib/use-now";
import { DescriptionEditor } from "./DescriptionEditor";
import { attentionEntries } from "./overview/attention";
import { NeedsAttention } from "./overview/NeedsAttention";
import { PerformanceCard } from "./overview/PerformanceCard";
import { ChannelsCard, RecentConversations, RecentKnowledge } from "./overview/RecentCards";
import { TodayCard } from "./overview/TodayCard";
import { dayRange, greeting, nextPost, todaySentence, todayTiles } from "./overview/today";
import { WorkspaceAvatar } from "./WorkspaceAvatar";

/** Days after today the calendar is read for, to name the next post on an empty day. */
const LOOKAHEAD_DAYS = 7;

const longDay = (zone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: zone,
  });

/**
 * The Overview: today's posts, what needs a person, production at a glance, the last 30 days,
 * and what the workspace is, where it publishes and what changed lately. On wide screens the
 * day and the work sit in the main column and the state of things in a rail beside it.
 */
/** A grid cell whose card fills it, so cards in one row (or the last of a column) end level. */
const cell = "flex min-w-0 flex-col *:flex-1";

export function WorkspaceOverview({ workspace }: { workspace: Workspace }) {
  useCalendarLive();
  useApprovalsLive();
  const now = useNow();
  const zone = workspace.timeZone;
  const day = toLocalDateTime(new Date(now), zone).date;

  const range = useMemo(() => dayRange(day, zone, LOOKAHEAD_DAYS), [day, zone]);
  const calendar = useQuery(
    calendarQueryOptions(calendarQueryKey(range.from, range.to, [], [], workspace.id)),
  );
  const approvals = useQuery(approvalsQueryOptions(workspace.id));
  const channels = useQuery(channelsQueryOptions(workspace.id));
  const publisher = useQuery(publisherStatusQueryOptions());
  const devices = useQuery(devicesQueryOptions());
  const progress = useQuery(progressListQueryOptions(workspace.id));

  const posts = calendar.data?.posts;
  const tiles = useMemo(
    () =>
      todayTiles(posts ?? [], day, zone, channels.data?.items, publisher.data?.mode === "dry-run"),
    [posts, day, zone, channels.data?.items, publisher.data?.mode],
  );
  const todayEnd = useMemo(() => dayRange(day, zone).to, [day, zone]);
  const next = useMemo(
    () =>
      nextPost(
        (posts ?? []).filter((post) => post.scheduledAt >= todayEnd),
        now,
      ),
    [posts, todayEnd, now],
  );
  const attention = attentionEntries({
    approvals: approvals.data,
    posts: posts?.filter((post) => post.scheduledAt < todayEnd),
    channels: channels.data?.items,
    devices: devices.data,
    progress: progress.data,
    now,
  });

  return (
    <>
      <OverviewHeader
        workspace={workspace}
        summary={calendar.isSuccess ? todaySentence(tiles) : null}
      />

      {/*
       * Two columns from `wide` up: the main column, and a rail beside it. Below `wide` both
       * dissolve into one flow ordered by `order-*` (two-up from `lg`). Every cell stretches to its
       * row and the last card of each column grows, so the columns always end level.
       */}
      <div className="grid gap-(--grid-gap) lg:grid-cols-2 wide:grid-cols-[minmax(0,1fr)_var(--rail-w)]">
        <div className="contents wide:flex wide:min-w-0 wide:flex-col wide:gap-(--grid-gap)">
          <div className={cn(cell, "order-1 lg:col-span-2")}>
            <TodayCard workspace={workspace} tiles={tiles} next={next} query={calendar} />
          </div>
          <div className={cn(cell, "order-4 empty:hidden lg:col-span-2")}>
            <PerformanceCard workspace={workspace} />
          </div>
          <div className="order-5 grid min-w-0 gap-(--grid-gap) lg:col-span-2 lg:grid-cols-2">
            <KnowledgeAndStats workspace={workspace} />
          </div>
          <div className={cn(cell, "order-6 wide:flex-1")}>
            <AboutCard workspace={workspace} />
          </div>
        </div>
        <div className="contents wide:flex wide:min-w-0 wide:flex-col wide:gap-(--grid-gap)">
          <div className={cn(cell, "order-2")}>
            <NeedsAttention
              workspace={workspace}
              entries={attention}
              // Every source of an entry: a list drawn before all have answered would grow.
              pending={
                approvals.isPending ||
                channels.isPending ||
                calendar.isPending ||
                devices.isPending ||
                progress.isPending
              }
            />
          </div>
          <div className={cn(cell, "order-3")}>
            <ProductionSummary workspaceId={workspace.id} workspaceSlug={workspace.slug} />
          </div>
          <div className={cn(cell, "order-7 wide:flex-1")}>
            <ChannelsCard workspace={workspace} />
          </div>
        </div>
      </div>
    </>
  );
}

function OverviewHeader({ workspace, summary }: { workspace: Workspace; summary: string | null }) {
  const me = useMe();
  const now = useNow();
  const firstName = me.name.trim().split(/\s+/)[0];
  const hello = `${greeting(new Date(now).getHours())}${firstName ? `, ${firstName}` : ""}.`;
  let date = "";
  try {
    date = longDay(workspace.timeZone).format(now);
  } catch {
    date = "";
  }

  return (
    <PageHeader
      title={
        <span className="flex items-center gap-3">
          <WorkspaceAvatar workspace={workspace} className="size-8 rounded-md text-sm" />
          <span className="min-w-0">{workspace.name}</span>
          {workspace.status === "archived" ? <Badge variant="secondary">Archived</Badge> : null}
        </span>
      }
      description={
        <span className="flex flex-wrap gap-x-1">
          <span>{hello}</span>
          {date ? <span>{date}.</span> : null}
          {summary ? (
            <span>{summary}</span>
          ) : (
            <Skeleton aria-hidden="true" className="my-1 h-3.5 w-48" />
          )}
        </span>
      }
      actions={
        <Button asChild variant="outline">
          <Link to="/w/$workspace/settings" params={{ workspace: workspace.slug }}>
            <SlidersHorizontalIcon aria-hidden="true" />
            <span className="max-sm:sr-only">Settings</span>
          </Link>
        </Button>
      }
    />
  );
}

/** Recent knowledge and conversations, side by side. */
function KnowledgeAndStats({ workspace }: { workspace: Workspace }) {
  // The same cache as the Knowledge page's unfiltered list.
  const knowledge = useInfiniteQuery(kbListQueryOptions(workspace.id, { kind: "all", tag: null }));
  const entries = knowledge.data?.pages.flatMap((page) => page.items);
  return (
    <>
      <RecentKnowledge workspace={workspace} entries={entries} query={knowledge} />
      <RecentConversations workspace={workspace} />
    </>
  );
}

/** The description, and how much is in the workspace. */
function AboutCard({ workspace }: { workspace: Workspace }) {
  const conversations = useQuery(conversationsQueryOptions(workspace.id));
  const knowledge = useInfiniteQuery(kbListQueryOptions(workspace.id, { kind: "all", tag: null }));
  const tags = useQuery(kbTagsQueryOptions(workspace.id));
  const entries = knowledge.data?.pages.flatMap((page) => page.items);

  return (
    <DescriptionEditor workspace={workspace}>
      <dl
        aria-label="Workspace stats"
        className="grid grid-cols-2 gap-x-6 gap-y-3 border-divider border-t pt-4 text-sm"
      >
        <Fact label="Conversations" pending={conversations.isPending}>
          {conversations.data?.length ?? "–"}
        </Fact>
        <Fact label="Knowledge entries" pending={knowledge.isPending}>
          {entries ? `${entries.length}${knowledge.hasNextPage ? "+" : ""}` : "–"}
        </Fact>
        <Fact label="Tags" pending={tags.isPending}>
          {tags.data?.length ?? "–"}
        </Fact>
        <Fact label="Last change">
          <RelativeTime value={workspace.updatedAt} />
        </Fact>
      </dl>
    </DescriptionEditor>
  );
}

function Fact({
  label,
  pending = false,
  children,
}: {
  label: string;
  pending?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="truncate text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium text-foreground tnum">
        {pending ? <Skeleton aria-hidden="true" className="my-0.5 h-4 w-8" /> : children}
      </dd>
    </div>
  );
}
