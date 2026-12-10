import type { ArchiveRun } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { cn } from "@loomcast/ui/lib/cn";
import { ChevronDownIcon, HistoryIcon } from "lucide-react";
import { Fragment, type KeyboardEvent, useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { TablePagination } from "@/components/TablePagination";
import { formatBytes } from "@/features/content-item/media-format";
import { SettingsCard, TableSkeleton } from "@/features/settings/SettingsCard";
import { type PageSearch, pageOf, usePagedQuery } from "@/lib/page-search";
import { formatCount, formatTook, RUN_ERROR_WORDS } from "./format";
import { archiveRunsQueryOptions, RUN_PAGE_SIZE } from "./queries";

/** Errors shown in an open run; the rest are counted. */
const SHOWN_ERRORS = 20;

/** The Result column: a dot and words. */
export function runResult(run: ArchiveRun): { tone: StatusTone; label: string } {
  switch (run.status) {
    case "running":
      return { tone: "violet", label: "Running" };
    case "failed":
      return { tone: "red", label: "Failed" };
    case "skipped":
      return { tone: "gray", label: "Skipped" };
    default:
      return run.errorCount > 0
        ? {
            tone: "amber",
            label: `Finished with ${formatCount(run.errorCount)} ${run.errorCount === 1 ? "error" : "errors"}`,
          }
        : { tone: "green", label: "Finished" };
  }
}

function absolute(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(iso),
  );
}

/** The Archive runs card: each run's result, what it moved and freed, and its errors. */
export function RunHistory({ paging }: { paging: PageSearch }) {
  const { page, pageSize } = pageOf(paging, RUN_PAGE_SIZE);
  const query = usePagedQuery((target) => archiveRunsQueryOptions(target, pageSize), page);
  const runs = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const [open, setOpen] = useState<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());

  const collapse = (event: KeyboardEvent, id: string) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setOpen(null);
    buttons.current.get(id)?.focus();
  };

  return (
    <SettingsCard
      title="Archive runs"
      count={query.isSuccess ? total : null}
      busy={query.isPending || query.isPlaceholderData}
    >
      {query.isPending ? (
        <TableSkeleton columns={["w-24", "w-16", "w-14", "w-12"]} />
      ) : query.isError ? (
        <ErrorState
          size="compact"
          title="Couldn't load the archive runs"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : runs.length === 0 ? (
        <EmptyState
          size="compact"
          icon={HistoryIcon}
          title="No runs yet"
          description="Runs appear here after the first one. Use Run now to start one."
        />
      ) : (
        <Table aria-label="Archive runs" className="table-fixed">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-1/4">Started</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="hidden w-28 sm:table-cell">Archived</TableHead>
              <TableHead className="w-24 text-right">Freed</TableHead>
              <TableHead className="hidden w-20 text-right md:table-cell">Skipped</TableHead>
              <TableHead className="hidden w-28 text-right md:table-cell">Took</TableHead>
              <TableHead className="w-28">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => {
              const result = runResult(run);
              const expanded = open === run.id;
              const detailId = `run-${run.id}-detail`;
              const hasDetail = run.errorCount > 0 || run.skipped > 0;
              return (
                <Fragment key={run.id}>
                  <TableRow className="align-top">
                    <TableCell className="h-auto py-3">
                      <span className="block truncate" title={absolute(run.startedAt)}>
                        <RelativeTime value={run.startedAt} format="relative" />
                      </span>
                      <span className="block text-muted-foreground text-xs">
                        {run.trigger === "schedule" ? "Scheduled" : "Manual"}
                        {run.mode === "dry_run" ? " · Dry run" : ""}
                      </span>
                    </TableCell>
                    <TableCell className="h-auto py-3">
                      <span className="inline-flex items-center gap-2">
                        <StatusDot tone={result.tone} />
                        {result.label}
                      </span>
                    </TableCell>
                    <TableCell className="hidden h-auto py-3 tnum sm:table-cell">
                      {run.mode === "dry_run"
                        ? `${formatCount(run.archived)} would move`
                        : `${formatCount(run.archived)} files`}
                    </TableCell>
                    <TableCell className="h-auto py-3 text-right tnum">
                      {formatBytes(run.bytesFreed)}
                    </TableCell>
                    <TableCell className="hidden h-auto py-3 text-right tnum md:table-cell">
                      {formatCount(run.skipped)}
                    </TableCell>
                    <TableCell className="hidden h-auto py-3 text-right tnum md:table-cell">
                      {run.finishedAt
                        ? formatTook(Date.parse(run.finishedAt) - Date.parse(run.startedAt))
                        : "—"}
                    </TableCell>
                    <TableCell className="h-auto py-2 text-right">
                      {hasDetail ? (
                        <Button
                          ref={(element) => {
                            buttons.current.set(run.id, element);
                          }}
                          variant="ghost"
                          size="sm"
                          aria-expanded={expanded}
                          aria-controls={detailId}
                          aria-label={`Details of the run started ${absolute(run.startedAt)}`}
                          onClick={() => setOpen(expanded ? null : run.id)}
                        >
                          Details
                          <ChevronDownIcon
                            aria-hidden="true"
                            className={cn("transition-transform", expanded && "rotate-180")}
                          />
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                  {expanded ? (
                    <TableRow id={detailId} className="bg-muted/40 hover:bg-muted/40">
                      <TableCell
                        colSpan={7}
                        className="h-auto whitespace-normal px-(--card-pad) py-3"
                      >
                        {/* biome-ignore lint/a11y/noStaticElementInteractions: Esc collapses the open detail. */}
                        <div
                          className="flex flex-col gap-2"
                          onKeyDown={(event) => collapse(event, run.id)}
                        >
                          <p className="text-sm text-text-2 tnum">
                            Scanned {formatCount(run.scanned)} · archived{" "}
                            {formatCount(run.archived)} · skipped {formatCount(run.skipped)} ·{" "}
                            {formatCount(run.errorCount)} errors
                          </p>
                          <ul className="flex flex-col gap-2">
                            {run.errors.slice(0, SHOWN_ERRORS).map((error, index) => (
                              <li
                                // Errors have no id; their order is fixed for a run.
                                key={index}
                                className="flex flex-col gap-0.5"
                              >
                                <span className="font-mono text-xs">{error.code}</span>
                                <span className="break-words text-sm">
                                  {RUN_ERROR_WORDS[error.code]
                                    ? `${RUN_ERROR_WORDS[error.code]} `
                                    : ""}
                                  {error.message}
                                </span>
                                {error.filename ? (
                                  <span className="text-muted-foreground text-xs">
                                    {error.workspaceName ? `${error.workspaceName} / ` : ""}
                                    {error.itemTitle}
                                    {` · ${error.filename}`}
                                  </span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                          {run.errorCount > SHOWN_ERRORS ? (
                            <p className="text-sm text-text-2">
                              and {formatCount(run.errorCount - SHOWN_ERRORS)} more. The list is
                              capped at {formatCount(100)}.
                            </p>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      )}
      {query.data && runs.length > 0 ? (
        <TablePagination
          page={page}
          pageSize={pageSize}
          defaultSize={RUN_PAGE_SIZE}
          total={total}
          pageCount={Math.max(1, Math.ceil(total / pageSize))}
          noun={["run", "runs"]}
          pending={query.isPlaceholderData}
        />
      ) : null}
    </SettingsCard>
  );
}
