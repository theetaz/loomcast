import { type PortfolioWorkspace, TASK_SEVERITIES } from "@loomcast/contracts";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, CircleCheckIcon } from "lucide-react";
import { formatFullCount } from "@/features/analytics/format";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";
import { TaskLink, taskCopy } from "./copy";
import { SEVERITY_TONE } from "./health";

/** Tasks listed per workspace; the rest are a link to the workspace's own overview. */
const SHOWN_PER_WORKSPACE = 3;

const worst = (entry: PortfolioWorkspace) =>
  Math.min(...entry.tasks.map((task) => TASK_SEVERITIES.indexOf(task.severity)));

/** Workspaces with tasks: the most severe first, then the most tasks, then by name. */
export function attentionGroups(workspaces: readonly PortfolioWorkspace[]): PortfolioWorkspace[] {
  return workspaces
    .filter((entry) => entry.workspace.status === "active" && entry.tasks.length > 0)
    .sort(
      (a, b) =>
        worst(a) - worst(b) ||
        b.tasks.length - a.tasks.length ||
        a.workspace.name.localeCompare(b.workspace.name),
    );
}

const row =
  "group/row flex min-h-11 items-center gap-3 px-(--card-pad) py-2.5 outline-none transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/**
 * What needs a person across the portfolio, grouped by workspace, most urgent first. Each task
 * opens the page that fixes it. Beside the chart on wide screens it is exactly as tall as the
 * chart card and scrolls inside; elsewhere it grows with its content.
 */
export function PortfolioAttention({
  workspaces,
  now,
  className,
}: {
  workspaces: readonly PortfolioWorkspace[];
  now: number;
  className?: string;
}) {
  const groups = attentionGroups(workspaces);
  const total = groups.reduce((sum, entry) => sum + entry.tasks.length, 0);

  return (
    <SectionCard
      title="Needs attention"
      note={total > 0 ? formatFullCount(total) : undefined}
      flush
      className={cn("min-h-0", className)}
      contentClassName="flex min-h-0 flex-1 flex-col"
    >
      {groups.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
          <CircleCheckIcon aria-hidden="true" className="size-5 text-muted-foreground" />
          <p className="font-medium text-foreground text-sm">Nothing needs you</p>
          <p className="text-muted-foreground text-sm">Every workspace is on track.</p>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <ul aria-label="Tasks by workspace">
            {groups.map((entry) => {
              const { workspace } = entry;
              const hidden = entry.tasks.length - SHOWN_PER_WORKSPACE;
              return (
                <li key={workspace.id} className="border-divider border-t">
                  <h3>
                    <Link
                      to="/w/$workspace"
                      params={{ workspace: workspace.slug }}
                      className={cn(row, "bg-muted/50 py-2")}
                    >
                      <WorkspaceAvatar workspace={workspace} className="size-5 text-2xs" />
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground text-sm">
                        {workspace.name}
                      </span>
                      <span className="text-muted-foreground text-xs tnum">
                        {formatFullCount(entry.tasks.length)}
                        <span className="sr-only">
                          {" "}
                          {entry.tasks.length === 1 ? "task" : "tasks"}
                        </span>
                      </span>
                      <ChevronRightIcon
                        aria-hidden="true"
                        className="size-4 text-muted-foreground"
                      />
                    </Link>
                  </h3>
                  <ul aria-label={`${workspace.name} tasks`}>
                    {entry.tasks.slice(0, SHOWN_PER_WORKSPACE).map((task) => {
                      const copy = taskCopy(task, workspace, now);
                      const tone = SEVERITY_TONE[task.severity];
                      return (
                        <li key={task.id} className="border-divider border-t">
                          <TaskLink task={task} workspace={workspace} className={row}>
                            <span className="flex w-1.5 shrink-0 justify-center self-start pt-1.5">
                              {tone ? <StatusDot tone={tone} /> : null}
                            </span>
                            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <span className="font-medium text-foreground text-sm">
                                {copy.title}
                                {tone ? (
                                  <span className="sr-only">
                                    , {task.severity === "critical" ? "urgent" : "soon"}
                                  </span>
                                ) : null}
                              </span>
                              <span className="line-clamp-2 min-w-0 text-muted-foreground text-sm">
                                {copy.text}
                              </span>
                            </span>
                            <ChevronRightIcon
                              aria-hidden="true"
                              className="size-4 shrink-0 text-muted-foreground"
                            />
                          </TaskLink>
                        </li>
                      );
                    })}
                    {hidden > 0 ? (
                      <li className="border-divider border-t">
                        <Link
                          to="/w/$workspace"
                          params={{ workspace: workspace.slug }}
                          className={cn(row, "text-muted-foreground text-sm")}
                        >
                          <span className="w-1.5 shrink-0" />
                          <span className="flex-1">
                            {formatFullCount(hidden)} more in {workspace.name}
                          </span>
                          <ChevronRightIcon aria-hidden="true" className="size-4" />
                        </Link>
                      </li>
                    ) : null}
                  </ul>
                </li>
              );
            })}
          </ul>
        </ScrollArea>
      )}
    </SectionCard>
  );
}
