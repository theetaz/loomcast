import type { FormatVersion } from "@loomcast/contracts";
import { Badge } from "@loomcast/ui/components/badge";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { diffJson, formatJsonValue, type JsonChange } from "./json-diff";
import { formatVersionsQueryOptions } from "./queries";

/**
 * Every version of a format, newest first. Opening one shows what it changed from the version
 * before, as a JSON diff of the rules: the path, the old value struck out and the new one.
 */
export function VersionHistory({
  formatId,
  currentVersionId,
}: {
  formatId: string;
  currentVersionId: string;
}) {
  const query = useQuery(formatVersionsQueryOptions(formatId));
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <SectionCard
      title="Version history"
      note={query.data ? <span className="tabular-nums">{query.data.items.length}</span> : null}
      flush
      aria-busy={query.isPending || undefined}
    >
      {query.isPending ? (
        <div aria-hidden="true" className="flex flex-col gap-3 px-(--card-pad) pb-(--card-pad)">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-28" />
        </div>
      ) : query.isError ? (
        <ErrorState
          size="compact"
          title="Couldn't load the history"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <ol className="flex flex-col border-divider border-t">
          {query.data.items.map((version, index) => {
            const previous = query.data.items[index + 1];
            const open = openId === version.id;
            return (
              <li key={version.id} className="border-divider border-t first:border-t-0">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`format-version-${version.id}`}
                  onClick={() => setOpenId(open ? null : version.id)}
                  className="flex h-11 w-full items-center gap-2 px-(--card-pad) text-left text-control outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <ChevronRightIcon
                    aria-hidden="true"
                    className={cn("size-3.5 shrink-0 text-muted-foreground", open && "rotate-90")}
                  />
                  <span className="font-medium text-foreground">Version {version.versionNo}</span>
                  {version.id === currentVersionId ? (
                    <Badge variant="default">Current</Badge>
                  ) : null}
                  <RelativeTime
                    value={version.createdAt}
                    className="ml-auto font-mono text-2xs text-muted-foreground"
                  />
                </button>
                {open ? (
                  <div id={`format-version-${version.id}`} className="px-(--card-pad) pb-3">
                    <VersionDiff version={version} previous={previous} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </SectionCard>
  );
}

export function VersionDiff({
  version,
  previous,
}: {
  version: FormatVersion;
  previous: FormatVersion | undefined;
}) {
  if (!previous) {
    return <p className="text-small text-muted-foreground">The first version of this format.</p>;
  }
  const changes = diffJson(previous.rules, version.rules);
  if (changes.length === 0) {
    return (
      <p className="text-small text-muted-foreground">
        Same rules as version {previous.versionNo}, such as after a rename.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-small text-muted-foreground">
        {changes.length === 1 ? "One change" : `${changes.length} changes`} from version{" "}
        {previous.versionNo}
      </p>
      <ul aria-label={`Changes in version ${version.versionNo}`} className="flex flex-col gap-1">
        {changes.map((change) => (
          <DiffLine key={change.path} change={change} />
        ))}
      </ul>
    </div>
  );
}

const valueClass = "rounded-xs px-1 font-mono text-xs break-all no-underline";

function DiffLine({ change }: { change: JsonChange }) {
  return (
    <li className="flex flex-col gap-0.5 rounded-md bg-secondary px-2 py-1.5 ring-1 ring-border">
      <code className="font-mono text-2xs text-muted-foreground">{change.path}</code>
      <div className="flex flex-wrap items-baseline gap-1">
        {change.kind === "list" ? (
          <>
            {change.removed.map((value) => (
              <del
                key={`-${formatJsonValue(value)}`}
                className={cn(valueClass, "bg-status-red/11 text-status-red")}
              >
                <span aria-hidden="true">− </span>
                {formatJsonValue(value)}
              </del>
            ))}
            {change.added.map((value) => (
              <ins
                key={`+${formatJsonValue(value)}`}
                className={cn(valueClass, "bg-status-green/11 text-status-green")}
              >
                <span aria-hidden="true">+ </span>
                {formatJsonValue(value)}
              </ins>
            ))}
          </>
        ) : (
          <>
            {change.kind !== "added" ? (
              <del className={cn(valueClass, "bg-status-red/11 text-status-red line-through")}>
                {formatJsonValue(change.before)}
              </del>
            ) : null}
            {change.kind === "changed" ? (
              <span aria-hidden="true" className="text-muted-foreground">
                →
              </span>
            ) : null}
            {change.kind !== "removed" ? (
              <ins className={cn(valueClass, "bg-status-green/11 text-status-green")}>
                {formatJsonValue(change.after)}
              </ins>
            ) : null}
          </>
        )}
      </div>
    </li>
  );
}
