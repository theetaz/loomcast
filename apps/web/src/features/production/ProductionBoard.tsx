import {
  type ContentProgress,
  PROGRESS_STEP_LABELS,
  PROGRESS_STEPS,
  type ProgressStepKey,
} from "@loomcast/contracts";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { CircleDashedIcon, FactoryIcon, LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { columnBleed } from "@/components/layout/PageColumn";
import { RelativeTime } from "@/components/RelativeTime";
import { ItemLink } from "@/features/content-item/ItemLink";
import { useWorkspaceParam } from "@/features/workspace/current";
import { useFocusItem } from "@/lib/use-focus-item";
import { ChangesRequestedLine } from "./ChangesRequestedLine";
import { ProgressPreview } from "./ProgressPreview";
import { StepBy, StepStrip } from "./ProgressSteps";
import { progressListQueryOptions, useProgressLive } from "./queries";

const ALL_STYLES = "";
/** The select can't hold an empty value, so "all" has its own. */
const ALL_VALUE = "__all";

/** Items in each step's column, in list order (most recently updated first). */
export function groupByStage(items: readonly ContentProgress[]) {
  const columns = new Map<ProgressStepKey, ContentProgress[]>(
    PROGRESS_STEPS.map((key) => [key, []]),
  );
  for (const item of items) {
    columns.get(item.stage)?.push(item);
  }
  return PROGRESS_STEPS.map((key) => ({ key, items: columns.get(key) ?? [] }));
}

/** The styles present, by how many items use them; items without one are left out. */
export function stylesOf(items: readonly ContentProgress[]): string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.style) counts.set(item.style, (counts.get(item.style) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s);
}

/**
 * How the workspace's content is being made outside Loomcast: one column per production step,
 * each item under the step it is on. Read-only; producers move items by reporting progress, and a
 * reviewer's request for changes puts an item under Script until its producer reports again.
 * `focus` points one card out when the board opens.
 */
export function ProductionBoard({ workspaceId, focus }: { workspaceId: string; focus?: string }) {
  useProgressLive();
  const query = useQuery(progressListQueryOptions(workspaceId));
  const [style, setStyle] = useState(ALL_STYLES);
  const boardRef = useRef<HTMLDivElement>(null);
  useFocusItem(boardRef, focus, query.isSuccess);

  const items = useMemo(
    () => (query.data ?? []).filter((item) => item.itemState !== "archived"),
    [query.data],
  );
  const styles = useMemo(() => stylesOf(items), [items]);
  const shown = style === ALL_STYLES ? items : items.filter((item) => item.style === style);
  const failed = shown.filter((item) => item.health === "failed").length;
  const active = shown.filter((item) => item.health === "active").length;

  if (query.isError) {
    return (
      <ErrorState
        title="Couldn't load production progress"
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  if (query.isPending) {
    return <BoardSkeleton />;
  }
  if (items.length === 0) {
    return (
      <EmptyState
        icon={FactoryIcon}
        title="No production progress yet"
        description="Content made outside Loomcast shows up here once its producer reports it. For Content Machine, run cm content sync."
      />
    );
  }

  return (
    <div ref={boardRef} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {styles.length > 0 ? (
          <Select
            value={style || ALL_VALUE}
            onValueChange={(value) => setStyle(value === ALL_VALUE ? ALL_STYLES : value)}
          >
            <SelectTrigger size="sm" aria-label="Video style" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>All styles</SelectItem>
              {styles.map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <p className="ml-auto flex gap-4 text-sm text-text-2 tnum" aria-live="polite">
          <span>
            {shown.length} {shown.length === 1 ? "item" : "items"}
          </span>
          {active > 0 ? (
            <span className="flex items-center gap-1.5">
              <StatusDot tone="blue" />
              {active} in progress
            </span>
          ) : null}
          {failed > 0 ? (
            <span className="flex items-center gap-1.5">
              <StatusDot tone="red" />
              {failed} failed
            </span>
          ) : null}
        </p>
      </div>
      <ScrollArea
        role="region"
        aria-label="Production board"
        orientation="horizontal"
        className={columnBleed.outer}
        viewportClassName={cn("snap-x snap-mandatory sm:snap-none", columnBleed.scrollPadding)}
      >
        <ol className={cn("flex w-max items-start gap-3 pb-3", columnBleed.inner)}>
          {groupByStage(shown).map((column) => (
            <li
              key={column.key}
              aria-label={`${PROGRESS_STEP_LABELS[column.key]}, ${column.items.length} ${column.items.length === 1 ? "item" : "items"}`}
              className={cn(
                "flex shrink-0 snap-start flex-col gap-2 rounded-xl bg-secondary/60 p-2",
                column.items.length > 0 ? "w-64" : "w-40",
              )}
            >
              <h3 className="flex h-7 items-center gap-2 px-1.5 font-medium text-foreground text-sm">
                {PROGRESS_STEP_LABELS[column.key]}
                <span className="text-muted-foreground text-xs tnum">{column.items.length}</span>
              </h3>
              {column.items.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {column.items.map((item) => (
                    <ProgressCard key={item.itemId} item={item} />
                  ))}
                </ul>
              ) : (
                <p className="px-1.5 pb-1 text-muted-foreground text-sm">Nothing here</p>
              )}
            </li>
          ))}
        </ol>
      </ScrollArea>
    </div>
  );
}

function ProgressCard({ item }: { item: ContentProgress }) {
  const workspaceParam = useWorkspaceParam();
  const failedStep = item.steps.find((step) => step.status === "failed");
  const stageStep = item.steps.find((step) => step.key === item.stage);
  return (
    <li
      data-item-id={item.itemId}
      className={cn(
        "relative flex gap-3 rounded-lg bg-card p-2.5 shadow-card transition-shadow hover:shadow-raised",
        "has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring",
        item.health === "failed" && "ring-1 ring-destructive/50",
        item.changesRequested && "ring-1 ring-warning/50",
        // Pointed out after a request for changes (`useFocusItem`).
        "data-[focused=true]:ring-2 data-[focused=true]:ring-primary",
      )}
    >
      <div className="w-10 shrink-0">
        <ProgressPreview assetId={item.previewAssetId} title={item.title} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <ItemLink
          itemId={item.itemId}
          from={{ key: "production" }}
          workspace={workspaceParam}
          className="line-clamp-2 font-medium text-foreground text-sm leading-snug outline-none after:absolute after:inset-0 after:rounded-lg after:content-['']"
        >
          {item.title}
        </ItemLink>
        {item.changesRequested ? (
          <>
            <ChangesRequestedLine request={item.changesRequested} />
            <div className="opacity-50">
              <span className="sr-only">Steps as last reported, before the request</span>
              <StepStrip steps={item.steps} />
            </div>
          </>
        ) : (
          <StepStrip steps={item.steps} />
        )}
        {stageStep && !item.changesRequested ? (
          // Above the card's own link, so the skill and tool open the catalogue instead.
          <StepBy step={stageStep} className="relative z-10 w-fit max-w-full" />
        ) : null}
        <div className="flex min-w-0 items-center gap-1.5 text-small text-muted-foreground">
          {item.health === "failed" ? (
            <span
              title={failedStep?.error ?? "A step failed"}
              className="inline-flex text-status-red"
            >
              <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
              <span className="sr-only">Failed: {failedStep?.error ?? "a step failed"}</span>
            </span>
          ) : item.health === "active" ? (
            <LoaderCircleIcon
              aria-label="In progress"
              className="size-3.5 text-status-blue motion-safe:animate-spin"
            />
          ) : null}
          {item.inferred ? (
            <span title="Steps guessed from the files" className="inline-flex">
              <CircleDashedIcon aria-hidden="true" className="size-3.5" />
              <span className="sr-only">Guessed from the files</span>
            </span>
          ) : null}
          {item.style ? <span className="min-w-0 truncate">{item.style}</span> : null}
          <RelativeTime value={item.reportedAt} className="ml-auto shrink-0 text-xs" />
        </div>
      </div>
    </li>
  );
}

const SKELETON_COLUMNS = ["a", "b", "c", "d"] as const;

function BoardSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span className="sr-only">Loading production</span>
      <Skeleton aria-hidden="true" className="ml-auto h-5 w-24" />
      <div aria-hidden="true" className="flex gap-3 overflow-hidden">
        {SKELETON_COLUMNS.map((key) => (
          <div
            key={key}
            className="flex w-64 shrink-0 flex-col gap-2 rounded-xl bg-secondary/60 p-2"
          >
            <Skeleton className="mx-1.5 my-1.5 h-4 w-20" />
            <Skeleton className="h-20 w-full rounded-lg" />
            <Skeleton className="h-20 w-full rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  );
}
