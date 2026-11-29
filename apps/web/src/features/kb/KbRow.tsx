import type { KbEntry, KbSearchHit } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { RelativeTime } from "@/components/RelativeTime";
import { Snippet } from "@/lib/snippet";
import { KIND_META } from "./kinds";

const rowLink = cn(
  "flex items-center gap-3 px-(--card-pad) outline-none transition-colors",
  "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
);

/** A row: kind icon, title, up to two tags and the age. The list draws the dividers. */
export function KbRow({ entry, workspaceParam }: { entry: KbEntry; workspaceParam: string }) {
  const meta = KIND_META[entry.kind];
  const Icon = meta.icon;
  return (
    <Link
      to="/w/$workspace/kb/$entryId"
      params={{ workspace: workspaceParam, entryId: entry.id }}
      className={cn(rowLink, "h-11")}
    >
      <Icon aria-hidden="true" className={"size-4 shrink-0 text-muted-foreground"} />
      <span className="sr-only">{meta.label}:</span>
      <span className="min-w-0 flex-1 truncate text-body text-foreground">{entry.title}</span>
      {entry.tags.length > 0 ? (
        <span className="hidden max-w-1/3 shrink-0 items-center gap-2 overflow-hidden text-muted-foreground text-sm sm:flex">
          {entry.tags.slice(0, 2).map((tag) => (
            <span key={tag} className="truncate">
              #{tag}
            </span>
          ))}
          {entry.tags.length > 2 ? (
            <span className="tabular-nums">+{entry.tags.length - 2}</span>
          ) : null}
        </span>
      ) : null}
      <span className="sr-only">updated</span>
      <RelativeTime
        value={entry.updatedAt}
        className="w-14 shrink-0 text-right text-muted-foreground text-sm tabular-nums"
      />
    </Link>
  );
}

/** A search result: kind icon and title, with the matched passage below. */
export function KbHitRow({ hit, workspaceParam }: { hit: KbSearchHit; workspaceParam: string }) {
  const meta = KIND_META[hit.kind];
  const Icon = meta.icon;
  return (
    <Link
      to="/w/$workspace/kb/$entryId"
      params={{ workspace: workspaceParam, entryId: hit.entryId }}
      className={cn(rowLink, "items-start py-2")}
    >
      <Icon aria-hidden="true" className={"mt-1 size-4 shrink-0 text-muted-foreground"} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-body text-foreground">
          <span className="sr-only">{meta.label}: </span>
          {hit.title}
        </span>
        {hit.snippet ? (
          <Snippet
            text={hit.snippet}
            className="line-clamp-2 break-words text-small text-muted-foreground"
          />
        ) : null}
      </span>
    </Link>
  );
}

const SKELETON_WIDTHS = ["w-1/2", "w-2/5", "w-3/5", "w-1/3", "w-1/2", "w-2/5"];

export function KbRowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-hidden="true">
      {SKELETON_WIDTHS.slice(0, rows).map((width, index) => (
        <div
          // The widths are a fixed list, so the index is a stable key.
          key={index}
          className="flex h-11 items-center gap-3 border-divider border-t px-(--card-pad) first:border-t-0"
        >
          <Skeleton className="size-4 rounded-sm" />
          <div className="flex-1">
            <Skeleton className={cn("h-3", width)} />
          </div>
          <Skeleton className="hidden h-2.5 w-20 sm:block" />
          <Skeleton className="h-2.5 w-10" />
        </div>
      ))}
    </div>
  );
}
