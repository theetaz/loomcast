import type { PortfolioWorkspace } from "@loomcast/contracts";
import { Badge } from "@loomcast/ui/components/badge";
import { Button } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@loomcast/ui/components/hover-card";
import { Label } from "@loomcast/ui/components/label";
import { Progress } from "@loomcast/ui/components/progress";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Switch } from "@loomcast/ui/components/switch";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { ArrowDownIcon, ArrowUpIcon, MoreHorizontalIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { BUSY_FADE } from "@/features/analytics/chart-kit";
import { formatCount, formatFullCount, NO_VALUE, plural } from "@/features/analytics/format";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";
import { formatUntil, TaskLink, taskCopy } from "./copy";
import { HEALTH, HealthPill, needsAttention, SEVERITY_TONE } from "./health";
import { change, type PortfolioSortKey, type PortfolioView, sortWorkspaces } from "./model";
import { ChangeDelta } from "./PortfolioKpis";
import { PORTFOLIO_RANGES } from "./queries";

/** The runway bar's scale: two weeks ahead is full. */
const RUNWAY_SCALE_DAYS = 14;

const SORT_LABELS: Record<PortfolioSortKey, string> = {
  attention: "Attention first",
  name: "Name",
  published: "Most published",
  views: "Most views",
  scheduled: "Runs out soonest",
  ideas: "Most ideas",
};

const isArchived = (entry: PortfolioWorkspace) => entry.workspace.status === "archived";
const isQuiet = (entry: PortfolioWorkspace) =>
  entry.health === "not_set_up" || entry.health === "archived";

/** Where the schedule stands, in words and as a bar. */
function Runway({ entry, className }: { entry: PortfolioWorkspace; className?: string }) {
  const { runway, workspace } = entry;
  if (isQuiet(entry)) return <span className="text-muted-foreground">{NO_VALUE}</span>;
  if (runway.mode === "just_in_time" && runway.openPosts === 0) {
    return (
      <span className={cn("flex flex-col gap-1", className)}>
        <span className="text-foreground">Just in time</span>
        <span className="text-muted-foreground text-xs">
          {plural(runway.postsLast7d, "post")} in 7 days
        </span>
      </span>
    );
  }
  if (runway.scheduledUntil === null) {
    return (
      <span className={cn("flex flex-col gap-1", className)}>
        <span className="text-destructive">Nothing scheduled</span>
        <Progress value={0} aria-label="Scheduled for none of the next 14 days" />
      </span>
    );
  }
  const days = runway.days ?? 0;
  const low = entry.tasks.some((task) => task.kind === "runway" && task.variant === "low");
  return (
    <span className={cn("flex flex-col gap-1", className)}>
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-foreground">
          Until {formatUntil(runway.scheduledUntil, workspace.timeZone)}
        </span>
        <span className="text-muted-foreground text-xs tnum">
          {plural(runway.openPosts, "post")}
        </span>
      </span>
      <Progress
        value={(Math.min(days, RUNWAY_SCALE_DAYS) / RUNWAY_SCALE_DAYS) * 100}
        aria-label={`Scheduled for ${Math.min(days, RUNWAY_SCALE_DAYS)} of the next ${RUNWAY_SCALE_DAYS} days`}
        indicatorClassName={low ? "bg-status-amber" : undefined}
      />
    </span>
  );
}

/** The health pill, and every reason behind it on hover or focus. */
function Health({ entry, now }: { entry: PortfolioWorkspace; now: number }) {
  const { workspace, tasks } = entry;
  const reasons = tasks.map((task) => ({ task, copy: taskCopy(task, workspace, now) }));
  const first = reasons[0];
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <HoverCard openDelay={150} closeDelay={100}>
        <HoverCardTrigger asChild>
          <button
            type="button"
            className="relative z-10 w-fit rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <HealthPill state={entry.health} />
          </button>
        </HoverCardTrigger>
        <HoverCardContent align="start" className="w-80">
          <p className="font-medium text-foreground text-sm">{HEALTH[entry.health].label}</p>
          {reasons.length === 0 ? (
            <p className="mt-1 text-muted-foreground text-sm">
              {entry.health === "archived"
                ? "Archived workspaces are left out of the totals."
                : entry.runway.scheduledUntil
                  ? `Posting, scheduled until ${formatUntil(entry.runway.scheduledUntil, workspace.timeZone)}, nothing waiting.`
                  : "Posting, with nothing waiting."}
            </p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1">
              {reasons.map(({ task, copy }) => {
                const tone = SEVERITY_TONE[task.severity];
                return (
                  <li key={task.id}>
                    <TaskLink
                      task={task}
                      workspace={workspace}
                      className="-mx-2 flex items-start gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex w-1.5 shrink-0 justify-center pt-1.5">
                        {tone ? <StatusDot tone={tone} /> : null}
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="text-foreground">{copy.title}</span>
                        <span className="line-clamp-2 text-muted-foreground">{copy.text}</span>
                      </span>
                    </TaskLink>
                  </li>
                );
              })}
            </ul>
          )}
        </HoverCardContent>
      </HoverCard>
      {first ? (
        <span className="truncate text-muted-foreground text-xs">
          {first.copy.reason}
          {reasons.length > 1 ? ` +${reasons.length - 1}` : ""}
        </span>
      ) : null}
    </span>
  );
}

/** The menu of a workspace's pages. */
function RowMenu({ entry }: { entry: PortfolioWorkspace }) {
  const { workspace, pipeline } = entry;
  const params = { workspace: workspace.slug };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="relative z-10 max-md:size-11"
          aria-label={`Open ${workspace.name}…`}
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem asChild>
          <Link to="/w/$workspace" params={params}>
            Overview
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/w/$workspace/calendar" params={params}>
            Calendar
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/w/$workspace/approvals" params={params}>
            Approvals
            {pipeline.review > 0 ? (
              <span className="ml-auto text-muted-foreground tnum">{pipeline.review}</span>
            ) : null}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/w/$workspace/production" params={params}>
            Production
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/w/$workspace/library" params={params} search={{ states: "idea" }}>
            Ideas
            {pipeline.ideas > 0 ? (
              <span className="ml-auto text-muted-foreground tnum">{pipeline.ideas}</span>
            ) : null}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/w/$workspace/analytics" params={params}>
            Analytics
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/w/$workspace/settings" params={params}>
            Workspace settings
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function channelsLine(entry: PortfolioWorkspace) {
  const { channels } = entry;
  if (channels.total === 0) return "No channels yet";
  return plural(channels.total, "channel");
}

/** A sortable column head. */
function SortHead({
  sortKey,
  view,
  onSort,
  className,
  children,
}: {
  sortKey: PortfolioSortKey;
  view: PortfolioView;
  onSort: (sort: PortfolioView["sort"]) => void;
  className?: string;
  children: ReactNode;
}) {
  const active = view.sort.key === sortKey;
  const Icon = view.sort.reverse ? ArrowUpIcon : ArrowDownIcon;
  return (
    <TableHead
      aria-sort={active ? (view.sort.reverse ? "ascending" : "descending") : undefined}
      className={className}
    >
      <button
        type="button"
        onClick={() => onSort({ key: sortKey, reverse: active ? !view.sort.reverse : false })}
        className={cn(
          "-mx-1 inline-flex items-center gap-1 rounded-sm px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          active && "text-foreground",
        )}
      >
        {children}
        {active ? <Icon aria-hidden="true" className="size-3.5" /> : null}
      </button>
    </TableHead>
  );
}

function WorkspaceTable({
  entries,
  view,
  onSort,
  now,
}: {
  entries: PortfolioWorkspace[];
  view: PortfolioView;
  onSort: (sort: PortfolioView["sort"]) => void;
  now: number;
}) {
  const period = PORTFOLIO_RANGES[view.range].short;
  return (
    <Table className="min-w-[56rem] table-fixed">
      <TableCaption className="sr-only">
        Workspaces, sorted by {SORT_LABELS[view.sort.key].toLowerCase()}
      </TableCaption>
      <colgroup>
        <col />
        <col className="w-44" />
        <col className="w-28" />
        <col className="w-28" />
        <col className="w-48" />
        <col className="w-16" />
        <col className="w-36" />
        <col className="w-12" />
      </colgroup>
      <TableHeader>
        <TableRow>
          <SortHead sortKey="name" view={view} onSort={onSort} className="pl-(--card-pad)">
            Workspace
          </SortHead>
          <SortHead sortKey="attention" view={view} onSort={onSort}>
            Health
          </SortHead>
          <SortHead sortKey="published" view={view} onSort={onSort} className="text-right">
            Published
          </SortHead>
          <SortHead sortKey="views" view={view} onSort={onSort} className="text-right">
            Views
          </SortHead>
          <SortHead sortKey="scheduled" view={view} onSort={onSort}>
            Scheduled
          </SortHead>
          <SortHead sortKey="ideas" view={view} onSort={onSort} className="text-right">
            Ideas
          </SortHead>
          <TableHead>In the works</TableHead>
          <TableHead className="pr-(--card-pad)">
            <span className="sr-only">Pages</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((entry) => {
          const { workspace, published, views, pipeline } = entry;
          const params = { workspace: workspace.slug };
          const quiet = isQuiet(entry);
          const works = [
            pipeline.approved > 0 ? `${pipeline.approved} approved` : null,
            pipeline.inProduction > 0 ? `${pipeline.inProduction} in production` : null,
          ].filter(Boolean);
          return (
            <TableRow
              key={workspace.id}
              data-workspace-id={workspace.id}
              className={cn(
                "relative align-top hover:bg-secondary focus-within:bg-secondary",
                isArchived(entry) && "text-muted-foreground",
              )}
            >
              <TableCell className="py-3 pl-(--card-pad)">
                <span className="flex min-w-0 items-center gap-3">
                  <WorkspaceAvatar workspace={workspace} className="size-8 text-sm" />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <Link
                      to="/w/$workspace"
                      params={params}
                      className="truncate font-medium text-foreground outline-none after:absolute after:inset-0 focus-visible:underline"
                    >
                      {workspace.name}
                    </Link>
                    <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
                      {isArchived(entry) ? <Badge variant="outline">Archived</Badge> : null}
                      {channelsLine(entry)}
                      {entry.channels.needsReauth > 0 ? (
                        <>
                          <StatusDot tone="amber" />
                          {entry.channels.needsReauth} to reconnect
                        </>
                      ) : null}
                    </span>
                  </span>
                </span>
              </TableCell>
              <TableCell className="py-3">
                <Health entry={entry} now={now} />
              </TableCell>
              <TableCell className="py-3 text-right tnum">
                <span
                  className="flex flex-col gap-0.5"
                  title={`${plural(published.items, "video")} on ${plural(entry.channels.total, "channel")}`}
                >
                  <span className="text-foreground">
                    {published.allTime === 0 ? NO_VALUE : formatFullCount(published.allTime)}
                  </span>
                  {published.inRange > 0 ? (
                    <span className="text-muted-foreground text-xs">
                      +{formatFullCount(published.inRange)} in {period}
                    </span>
                  ) : null}
                </span>
              </TableCell>
              <TableCell className="py-3 text-right tnum">
                {views.inRange === null ? (
                  <span
                    className="text-muted-foreground"
                    title={quiet ? undefined : "No insights captured yet"}
                  >
                    {NO_VALUE}
                  </span>
                ) : (
                  <Link
                    to="/w/$workspace/analytics"
                    params={params}
                    search={{ range: view.range }}
                    className="relative z-10 inline-flex flex-col items-end gap-0.5 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      className="text-foreground"
                      title={`${formatFullCount(views.inRange)} views`}
                    >
                      {formatCount(views.inRange)}
                    </span>
                    <ChangeDelta value={change(views.inRange, views.previous)} label={period} />
                  </Link>
                )}
              </TableCell>
              <TableCell className="py-3">
                {quiet ? (
                  <span className="text-muted-foreground">{NO_VALUE}</span>
                ) : (
                  <Link
                    to="/w/$workspace/calendar"
                    params={params}
                    className="relative z-10 block rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Runway entry={entry} />
                  </Link>
                )}
              </TableCell>
              <TableCell className="py-3 text-right tnum">
                {quiet && pipeline.ideas === 0 ? (
                  <span className="text-muted-foreground">{NO_VALUE}</span>
                ) : (
                  <Link
                    to="/w/$workspace/library"
                    params={params}
                    search={{ states: "idea" }}
                    className="relative z-10 rounded-sm text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {formatFullCount(pipeline.ideas)}
                  </Link>
                )}
              </TableCell>
              <TableCell className="py-3">
                {entry.health === "not_set_up" && entry.tasks[0] ? (
                  <TaskLink
                    task={entry.tasks[0]}
                    workspace={workspace}
                    className="relative z-10 text-foreground text-sm underline-offset-2 outline-none hover:underline focus-visible:underline"
                  >
                    {entry.tasks[0].kind === "no-channel"
                      ? "Connect a channel"
                      : "Add the first idea"}
                  </TaskLink>
                ) : (
                  <span className="flex flex-col gap-0.5">
                    {pipeline.review > 0 ? (
                      <Link
                        to="/w/$workspace/approvals"
                        params={params}
                        className="relative z-10 flex w-fit items-center gap-1.5 rounded-sm text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <StatusDot tone="amber" />
                        {formatFullCount(pipeline.review)} to review
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">
                        {works.length > 0 ? "" : NO_VALUE}
                      </span>
                    )}
                    {works.length > 0 ? (
                      <Link
                        to="/w/$workspace/production"
                        params={params}
                        className="relative z-10 w-fit rounded-sm text-muted-foreground text-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {works.join(" · ")}
                      </Link>
                    ) : null}
                  </span>
                )}
              </TableCell>
              <TableCell className="py-2.5 pr-(--card-pad) text-right">
                <RowMenu entry={entry} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-medium text-foreground tnum">{children}</dd>
    </div>
  );
}

function WorkspaceTile({
  entry,
  period,
  now,
}: {
  entry: PortfolioWorkspace;
  period: string;
  now: number;
}) {
  const { workspace, published, views, pipeline } = entry;
  const params = { workspace: workspace.slug };
  const reasons = entry.tasks.map((task) => taskCopy(task, workspace, now).reason);
  const links =
    "inline-flex min-h-11 items-center gap-1 rounded-sm text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-8";
  return (
    <article
      data-workspace-id={workspace.id}
      className={cn(
        "relative flex h-full min-w-0 flex-col gap-3 bg-card p-(--card-pad) transition-colors focus-within:bg-secondary/50 hover:bg-secondary/50",
        isArchived(entry) && "text-muted-foreground",
      )}
    >
      <header className="flex min-w-0 items-start gap-3">
        <WorkspaceAvatar workspace={workspace} className="size-9 text-sm" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="min-w-0">
            <Link
              to="/w/$workspace"
              params={params}
              className="block truncate font-medium text-foreground outline-none after:absolute after:inset-0 focus-visible:underline"
            >
              {workspace.name}
            </Link>
          </h3>
          <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
            {isArchived(entry) ? <Badge variant="outline">Archived</Badge> : null}
            {channelsLine(entry)}
          </span>
        </div>
        <HealthPill state={entry.health} className="shrink-0" />
      </header>

      {reasons.length > 0 && entry.health !== "archived" ? (
        <p className="text-pretty text-sm text-text-2">
          {reasons.slice(0, 2).join(" · ")}
          {reasons.length > 2 ? ` · +${reasons.length - 2} more` : ""}
        </p>
      ) : null}

      {entry.health === "not_set_up" && entry.tasks[0] ? (
        <TaskLink
          task={entry.tasks[0]}
          workspace={workspace}
          className={cn(links, "relative z-10 mt-auto w-fit")}
        >
          {entry.tasks[0].kind === "no-channel" ? "Connect a channel" : "Add the first idea"}
        </TaskLink>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @min-[26rem]/tile:grid-cols-4">
            <Figure label="Published">{formatFullCount(published.allTime)}</Figure>
            <Figure label="Views">
              <span className="flex flex-wrap items-baseline gap-x-1.5">
                {views.inRange === null ? NO_VALUE : formatCount(views.inRange)}
                <ChangeDelta value={change(views.inRange, views.previous)} label={period} />
              </span>
            </Figure>
            <Figure label="Scheduled">{formatFullCount(entry.runway.openPosts)}</Figure>
            <Figure label="Ideas">{formatFullCount(pipeline.ideas)}</Figure>
          </dl>
          <Runway entry={entry} className="text-sm" />
          <nav
            aria-label={`${workspace.name} pages`}
            className="relative z-10 mt-auto flex flex-wrap gap-x-4 text-sm"
          >
            <Link to="/w/$workspace/approvals" params={params} className={links}>
              Approvals
              {pipeline.review > 0 ? (
                <span className="text-muted-foreground tnum">{pipeline.review}</span>
              ) : null}
            </Link>
            <Link to="/w/$workspace/calendar" params={params} className={links}>
              Calendar
            </Link>
            <Link to="/w/$workspace/production" params={params} className={links}>
              Production
            </Link>
            <Link
              to="/w/$workspace/library"
              params={params}
              search={{ states: "idea" }}
              className={links}
            >
              Ideas
              {pipeline.ideas > 0 ? (
                <span className="text-muted-foreground tnum">{pipeline.ideas}</span>
              ) : null}
            </Link>
          </nav>
        </>
      )}
    </article>
  );
}

/**
 * Every workspace at a glance: a sortable table when the column is wide, cards when it is not.
 * "Needs attention" narrows to the workspaces at risk or needing attention; archived workspaces
 * come last, muted, when shown.
 */
export function PortfolioWorkspaces({
  workspaces,
  view,
  onViewChange,
  now,
  busy,
}: {
  workspaces: readonly PortfolioWorkspace[];
  view: PortfolioView;
  onViewChange: (change: Partial<PortfolioView>) => void;
  now: number;
  busy: boolean;
}) {
  const id = useId();
  const archivedCount = workspaces.filter(isArchived).length;
  const flagged = workspaces.filter(
    (entry) => !isArchived(entry) && needsAttention(entry.health),
  ).length;
  const sorted = sortWorkspaces(workspaces, view.sort).filter(
    (entry) =>
      (view.archived || !isArchived(entry)) &&
      (!view.attentionOnly || needsAttention(entry.health)),
  );
  const shown = sorted;

  return (
    <SectionCard
      title="Workspaces"
      note={formatFullCount(shown.length)}
      flush
      aria-busy={busy || undefined}
      className={BUSY_FADE}
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <ToggleGroup
            type="single"
            aria-label="Show"
            value={view.attentionOnly ? "attention" : "all"}
            onValueChange={(next) => {
              if (next) onViewChange({ attentionOnly: next === "attention" });
            }}
          >
            <ToggleGroupItem value="all" className="px-3">
              All
            </ToggleGroupItem>
            <ToggleGroupItem value="attention" className="px-3" disabled={flagged === 0}>
              Needs attention
            </ToggleGroupItem>
          </ToggleGroup>
          <Select
            value={`${view.sort.reverse ? "-" : ""}${view.sort.key}`}
            onValueChange={(value) =>
              onViewChange({
                sort: {
                  key: value.replace(/^-/, "") as PortfolioSortKey,
                  reverse: value.startsWith("-"),
                },
              })
            }
          >
            <SelectTrigger
              size="sm"
              aria-label="Sort"
              className="w-44 @min-[58rem]/portfolio:hidden"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(SORT_LABELS) as PortfolioSortKey[]).map((key) => (
                <SelectItem key={key} value={key}>
                  {SORT_LABELS[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      }
    >
      {shown.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-divider border-t px-6 py-8 text-center">
          <p className="text-muted-foreground text-sm">Nothing needs attention.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onViewChange({ attentionOnly: false })}
          >
            Show all
          </Button>
        </div>
      ) : (
        <>
          <div className="hidden border-divider border-t @min-[58rem]/portfolio:block">
            <WorkspaceTable
              entries={shown}
              view={view}
              onSort={(sort) => onViewChange({ sort })}
              now={now}
            />
          </div>
          <ul
            aria-label="Workspace summaries"
            className="grid gap-px overflow-hidden rounded-b-xl border-divider border-t bg-divider @min-[36rem]/portfolio:grid-cols-2 @min-[58rem]/portfolio:hidden @min-[36rem]/portfolio:[&>li:last-child:nth-child(odd)]:col-span-2"
          >
            {shown.map((entry) => (
              <li key={entry.workspace.id} className="@container/tile min-w-0">
                <WorkspaceTile
                  entry={entry}
                  period={PORTFOLIO_RANGES[view.range].short}
                  now={now}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {archivedCount > 0 ? (
        <div className="flex items-center gap-2.5 border-divider border-t px-(--card-pad) py-3">
          <Switch
            id={`${id}-archived`}
            checked={view.archived}
            onCheckedChange={(archived) => onViewChange({ archived })}
          />
          <Label htmlFor={`${id}-archived`} className="font-normal text-control">
            Show archived
            <span className="text-muted-foreground text-xs tnum">{archivedCount}</span>
          </Label>
        </div>
      ) : null}
    </SectionCard>
  );
}
