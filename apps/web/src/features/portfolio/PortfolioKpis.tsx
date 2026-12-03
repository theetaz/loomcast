import type { Portfolio } from "@loomcast/contracts";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { Sparkline } from "@loomcast/ui/components/sparkline";
import { Delta, StatGroup, StatTile } from "@loomcast/ui/components/stat-tile";
import { cn } from "@loomcast/ui/lib/cn";
import type { ReactNode } from "react";
import { BUSY_FADE } from "@/features/analytics/chart-kit";
import { formatCount, formatFullCount, NO_VALUE, plural } from "@/features/analytics/format";
import { formatUntil } from "./copy";
import { change, totalSeries } from "./model";
import { PORTFOLIO_RANGES, type PortfolioRange } from "./queries";

const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 });

/** The change against the period before, or nothing when there is nothing to compare. */
export function ChangeDelta({ value, label }: { value: number | null; label: string }) {
  if (value === null) return null;
  const direction = Math.abs(value) < 0.005 ? "flat" : value > 0 ? "up" : "down";
  return (
    <Delta direction={direction} title={`${percent.format(value)} on the previous ${label}`}>
      {percent.format(Math.abs(value))}
    </Delta>
  );
}

function Note({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("block text-pretty text-muted-foreground text-xs", className)}>
      {children}
    </span>
  );
}

/**
 * Four figures across every active workspace: views and posts in the period (with the change on
 * the period before and the shape of it), what is scheduled from now on and the ideas waiting.
 */
export function PortfolioKpis({
  portfolio,
  range,
  busy,
}: {
  portfolio: Portfolio;
  range: PortfolioRange;
  busy: boolean;
}) {
  const { totals } = portfolio;
  const period = PORTFOLIO_RANGES[range].short;
  const active = portfolio.workspaces.filter((entry) => entry.workspace.status === "active");
  const empty = active.filter(
    (entry) =>
      entry.runway.mode === "planned" && entry.tasks.some((task) => task.variant === "empty"),
  );
  const soonest = active
    .filter((entry) => entry.runway.mode === "planned" && entry.runway.scheduledUntil !== null)
    .sort((a, b) =>
      (a.runway.scheduledUntil ?? "").localeCompare(b.runway.scheduledUntil ?? ""),
    )[0];
  const withIdeas = active.filter((entry) => entry.pipeline.ideas > 0).length;

  return (
    <StatGroup
      aria-label={`All workspaces, last ${period}`}
      aria-busy={busy || undefined}
      className={BUSY_FADE}
    >
      <StatTile
        label="Views"
        value={totals.views === null ? NO_VALUE : formatCount(totals.views)}
        title="Views of posts that went live in the period, from each post's latest capture. Dry-run posts are not counted."
        delta={<ChangeDelta value={change(totals.views, totals.previous.views)} label={period} />}
        chart={
          totals.views === null ? (
            <Note>No insights captured yet</Note>
          ) : (
            <Sparkline values={totalSeries(portfolio, "views")} tone={1} />
          )
        }
      />
      <StatTile
        label="Posts published"
        value={formatFullCount(totals.posts)}
        delta={<ChangeDelta value={change(totals.posts, totals.previous.posts)} label={period} />}
        chart={
          <>
            <Sparkline values={totalSeries(portfolio, "posts")} tone={5} />
            <Note className="mt-1">{formatFullCount(totals.postsAllTime)} all time</Note>
          </>
        }
      />
      <StatTile
        label="Scheduled"
        value={formatFullCount(totals.openPosts)}
        title="Posts planned or queued on any channel, from now on."
        chart={
          empty.length > 0 ? (
            <Note className="flex items-center gap-1.5">
              <StatusDot tone="red" />
              {empty.length === 1
                ? `${empty[0]?.workspace.name} has nothing scheduled`
                : `${empty.length} workspaces have nothing scheduled`}
            </Note>
          ) : soonest?.runway.scheduledUntil ? (
            <Note>
              First to run out: {soonest.workspace.name},{" "}
              {formatUntil(soonest.runway.scheduledUntil, soonest.workspace.timeZone)}
            </Note>
          ) : (
            <Note>Across {plural(active.length, "workspace")}</Note>
          )
        }
      />
      <StatTile
        label="Ideas waiting"
        value={formatFullCount(totals.ideas)}
        title="Items still at the idea stage."
        chart={
          <Note>
            {withIdeas === 0 ? "No ideas yet" : `In ${plural(withIdeas, "workspace")}`}
            {totals.review > 0 ? (
              <span className="block">
                {formatFullCount(totals.review)} more waiting for approval
              </span>
            ) : null}
          </Note>
        }
      />
    </StatGroup>
  );
}
