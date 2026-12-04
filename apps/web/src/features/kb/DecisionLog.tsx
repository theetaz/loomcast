import type { KbEntry, Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { PlusIcon, ReplaceIcon } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { TablePagination } from "@/components/TablePagination";
import { formatDateTime } from "@/lib/format";
import { type PageSearch, pageOf, usePagedQuery } from "@/lib/page-search";
import { DecisionPill, decisionOf } from "./decisions";
import { KbRowsSkeleton } from "./KbRow";
import { KIND_META } from "./kinds";
import { kbPageQueryOptions } from "./queries";

const NOUN = ["decision", "decisions"] as const;
const DECISIONS = { kind: "decision", tag: null } as const;

const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

/**
 * The workspace's decisions as a timeline, newest first, in numbered pages whose page and size
 * live in the address. Active decisions can be superseded; superseded ones link to what replaced
 * them (named when the replacement is on the same page).
 */
export function DecisionLog({
  workspace,
  workspaceParam,
  paging,
}: {
  workspace: Workspace;
  workspaceParam: string;
  paging: PageSearch;
}) {
  const { page, pageSize } = pageOf(paging);
  const list = usePagedQuery(
    (target) => kbPageQueryOptions(workspace.id, DECISIONS, target, pageSize, "-created"),
    page,
  );

  if (list.isPending) return <KbRowsSkeleton rows={4} />;
  if (list.isError) {
    return (
      <ErrorState
        size="compact"
        title="Couldn't load the decisions"
        error={list.error}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    );
  }

  const decisions = list.data.items;
  const total = list.data.total;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const titles = new Map(decisions.map((entry) => [entry.id, entry.title]));
  const record = (
    <Button asChild>
      <Link
        to="/w/$workspace/kb/new"
        params={{ workspace: workspaceParam }}
        search={{ kind: "decision" }}
      >
        <PlusIcon aria-hidden="true" />
        Record decision
      </Link>
    </Button>
  );

  if (decisions.length === 0) {
    return (
      <EmptyState
        size="compact"
        icon={KIND_META.decision.icon}
        title="No decisions yet"
        description="Record what you decided and why, so later scripts stay consistent."
        action={record}
      />
    );
  }

  const active = decisions.filter((entry) => decisionOf(entry).status === "active").length;

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-3 border-divider border-b px-3.5 py-2.5">
        <p className="min-w-0 flex-1 text-small text-muted-foreground tabular-nums">
          {pageCount === 1
            ? `${active} active · ${decisions.length - active} superseded`
            : `${new Intl.NumberFormat().format(total)} decisions`}
        </p>
        <Button asChild variant="outline" size="sm">
          <Link
            to="/w/$workspace/kb/new"
            params={{ workspace: workspaceParam }}
            search={{ kind: "decision" }}
          >
            <PlusIcon aria-hidden="true" />
            Record decision
          </Link>
        </Button>
      </div>
      <ol
        aria-label="Decision log"
        className={cn(
          "flex flex-col px-3.5 pt-4 transition-opacity duration-150 motion-reduce:transition-none",
          list.isPlaceholderData && "pointer-events-none opacity-60",
        )}
      >
        {decisions.map((entry, index) => (
          <DecisionItem
            key={entry.id}
            entry={entry}
            workspaceParam={workspaceParam}
            last={index === decisions.length - 1}
            supersededByTitle={(id) => titles.get(id)}
          />
        ))}
      </ol>
      <TablePagination
        page={page}
        pageSize={pageSize}
        total={total}
        pageCount={pageCount}
        noun={NOUN}
        pending={list.isPlaceholderData}
      />
    </div>
  );
}

function DecisionItem({
  entry,
  workspaceParam,
  last,
  supersededByTitle,
}: {
  entry: KbEntry;
  workspaceParam: string;
  last: boolean;
  supersededByTitle: (id: string) => string | undefined;
}) {
  const data = decisionOf(entry);
  const superseded = data.status === "superseded";
  return (
    <li className="grid grid-cols-[--spacing(3)_minmax(0,1fr)] gap-x-3">
      <div aria-hidden="true" className="flex flex-col items-center">
        <span
          className={cn(
            "mt-1.5 size-2.5 shrink-0 rounded-full ring-3 ring-card",
            superseded ? "bg-status-gray/50" : "bg-foreground",
          )}
        />
        {last ? null : <span className="w-px flex-1 bg-divider" />}
      </div>
      <article className={cn("flex min-w-0 flex-col gap-1", last ? "pb-4" : "pb-5")}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-muted-foreground">
          <time
            dateTime={entry.createdAt}
            title={formatDateTime(entry.createdAt)}
            className="tabular-nums"
          >
            {dateFormat.format(Date.parse(entry.createdAt))}
          </time>
          <DecisionPill status={data.status} />
        </div>
        <h3 className="min-w-0">
          <Link
            to="/w/$workspace/kb/$entryId"
            params={{ workspace: workspaceParam, entryId: entry.id }}
            className={cn(
              "rounded-sm font-medium text-body outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
              superseded ? "text-text-2" : "text-foreground",
            )}
          >
            {entry.title}
          </Link>
        </h3>
        <p
          className={cn(
            "line-clamp-3 max-w-prose whitespace-pre-line break-words text-body",
            superseded ? "text-muted-foreground" : "text-text-2",
          )}
        >
          {data.decision}
        </p>
        {data.rationale ? (
          <p className="line-clamp-2 max-w-prose break-words text-small text-muted-foreground">
            Why: {data.rationale}
          </p>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {superseded ? (
            data.supersededBy ? (
              <Link
                to="/w/$workspace/kb/$entryId"
                params={{ workspace: workspaceParam, entryId: data.supersededBy }}
                className="inline-flex min-w-0 items-center gap-1 rounded-sm text-small text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ReplaceIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="truncate">
                  Superseded by {supersededByTitle(data.supersededBy) ?? "a later decision"}
                </span>
              </Link>
            ) : null
          ) : (
            <Button asChild variant="ghost" size="xs" className="-ml-2">
              <Link
                to="/w/$workspace/kb/new"
                params={{ workspace: workspaceParam }}
                search={{ kind: "decision", supersedes: entry.id }}
                aria-label={`Supersede “${entry.title}”`}
              >
                <ReplaceIcon aria-hidden="true" />
                Supersede
              </Link>
            </Button>
          )}
        </div>
      </article>
    </li>
  );
}
