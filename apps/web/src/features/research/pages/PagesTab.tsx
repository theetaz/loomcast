import type { ResearchPage, Workspace } from "@loomcast/contracts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@loomcast/ui/components/alert-dialog";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Checkbox } from "@loomcast/ui/components/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@loomcast/ui/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@loomcast/ui/components/tooltip";
import { useQuery } from "@tanstack/react-query";
import {
  MoreHorizontalIcon,
  PauseIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { errorMessage, isApiError } from "@/lib/api";
import {
  formatCount,
  formatFullCount,
  formatPerWeek,
  formatRelevance,
  listSourceLabel,
  pageLabel,
  pageName,
  plural,
  RESEARCH_PLATFORM_LABELS,
  RESEARCH_SOURCE_LABELS,
  refreshLabel,
  sourceDetail,
} from "../format";
import { researchPagePath } from "../links";
import {
  researchPagesQueryOptions,
  useDeletePage,
  useRefreshPage,
  useUpdatePage,
} from "../queries";
import { HrefLink } from "../shell/HrefLink";
import { AddPagesDialog } from "./AddPagesDialog";
import { CONTEXT_KIT, DROPDOWN_KIT, PageMenuItems } from "./PageActions";
import { PageAvatar, PageStateChip, pageState, TrendSpark } from "./PageBits";

const COLUMNS = [
  { key: "page", label: "Page" },
  { key: "platform", label: "Platform" },
  { key: "source", label: "Source" },
  { key: "relevance", label: "Relevance", numeric: true },
  { key: "followers", label: "Followers", numeric: true },
  { key: "perWeek", label: "Posts a week", numeric: true },
  { key: "median", label: "Median views", numeric: true },
  { key: "breakouts", label: "Breakouts (90 days)", numeric: true },
  { key: "listed", label: "Last listed" },
  { key: "refresh", label: "Refresh" },
  { key: "actions", label: "Actions", hidden: true },
] as const;

/** The "Add page" button, which opens the dialog; the page's primary action. */
export function AddPageButton({
  workspaceId,
  variant,
}: {
  workspaceId: string;
  variant?: "outline";
}) {
  return (
    <AddPagesDialog workspaceId={workspaceId}>
      <Button variant={variant}>
        <PlusIcon aria-hidden="true" />
        Add page
      </Button>
    </AddPagesDialog>
  );
}

/**
 * Research > Pages (spec 5c): every page of the workspace as a table, most relevant first, with
 * its numbers, a 12-point followers line, who listed it last and how often it is refreshed.
 * Selected pages can be refreshed now, paused or removed together.
 */
export function PagesTab({ workspace }: { workspace: Pick<Workspace, "id" | "slug"> }) {
  const pages = useQuery(researchPagesQueryOptions(workspace.id));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [removing, setRemoving] = useState<ResearchPage | null>(null);

  if (pages.data === undefined) {
    return pages.isError ? (
      <ErrorState
        title="Couldn't load the pages"
        error={pages.error}
        onRetry={() => void pages.refetch()}
        retrying={pages.isFetching}
      />
    ) : (
      <SectionCard title="Pages" flush>
        <PagesTableSkeleton rows={6} />
      </SectionCard>
    );
  }

  const items = pages.data.items;
  if (items.length === 0) {
    return (
      <SectionCard title="Pages">
        <EmptyState
          icon={UsersIcon}
          title="No pages yet"
          description="Add pages worth learning from by link or @handle. Their posts are listed by a studio Mac, then they land on the map."
          action={<AddPageButton workspaceId={workspace.id} variant="outline" />}
        />
      </SectionCard>
    );
  }

  const chosen = items.filter((page) => selected.has(page.id));
  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allChecked =
    chosen.length === items.length ? true : chosen.length > 0 ? "indeterminate" : false;

  return (
    <SectionCard
      title="Pages"
      note={plural(items.length, "page")}
      flush
      contentClassName="flex flex-col"
    >
      <BulkBar pages={chosen} onDone={() => setSelected(new Set())} />
      <Table aria-label="Research pages">
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <Checkbox
                aria-label="Select all pages"
                checked={allChecked}
                onCheckedChange={(on) =>
                  setSelected(on === true ? new Set(items.map((page) => page.id)) : new Set())
                }
              />
            </TableHead>
            {COLUMNS.map((column) =>
              "hidden" in column ? (
                <TableHead key={column.key} className="w-10">
                  <span className="sr-only">{column.label}</span>
                </TableHead>
              ) : (
                <TableHead
                  key={column.key}
                  className={"numeric" in column ? "text-right" : undefined}
                >
                  {column.label}
                </TableHead>
              ),
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((page) => (
            <PageRow
              key={page.id}
              page={page}
              workspaceSlug={workspace.slug}
              selected={selected.has(page.id)}
              onSelect={(on) => toggle(page.id, on)}
              onRemove={() => setRemoving(page)}
            />
          ))}
        </TableBody>
      </Table>
      <RemovePagesDialog
        pages={removing ? [removing] : []}
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        onRemoved={() => {
          if (removing) toggle(removing.id, false);
        }}
      />
    </SectionCard>
  );
}

function PageRow({
  page,
  workspaceSlug,
  selected,
  onSelect,
  onRemove,
}: {
  page: ResearchPage;
  workspaceSlug: string;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onRemove: () => void;
}) {
  const state = pageState(page);
  const source = listSourceLabel(page);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <TableRow data-page-id={page.id} data-state={selected ? "selected" : undefined}>
          <TableCell>
            <Checkbox
              aria-label={`Select ${pageLabel(page)}`}
              checked={selected}
              onCheckedChange={(on) => onSelect(on === true)}
            />
          </TableCell>
          <TableCell className="min-w-56 max-w-80">
            <div className="flex min-w-0 items-center gap-2.5">
              <PageAvatar page={page} />
              <div className="flex min-w-0 flex-col">
                <HrefLink
                  href={researchPagePath(workspaceSlug, page.id)}
                  aria-label={pageLabel(page)}
                  className="truncate font-medium text-foreground hover:underline"
                >
                  {pageName(page)}
                </HrefLink>
                {page.displayName ? (
                  <span className="truncate text-muted-foreground text-xs">{page.displayName}</span>
                ) : null}
                {state ? <PageStateChip state={state} /> : null}
              </div>
            </div>
          </TableCell>
          <TableCell>{RESEARCH_PLATFORM_LABELS[page.platform]}</TableCell>
          <TableCell>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-slot="page-source"
                  className="cursor-default whitespace-nowrap rounded-sm text-text-2 underline decoration-dotted decoration-border underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {RESEARCH_SOURCE_LABELS[page.source]}
                </button>
              </TooltipTrigger>
              <TooltipContent>{sourceDetail(page)}</TooltipContent>
            </Tooltip>
          </TableCell>
          <TableCell className="text-right tabular-nums">
            {formatRelevance(page.relevance)}
          </TableCell>
          <TableCell className="text-right">
            <span className="inline-flex items-center gap-2 tabular-nums">
              <TrendSpark values={page.followersTrend} />
              <span title={formatFullCount(page.followers)}>{formatCount(page.followers)}</span>
            </span>
          </TableCell>
          <TableCell className="text-right tabular-nums">
            {formatPerWeek(page.postsPerWeek)}
          </TableCell>
          <TableCell className="text-right tabular-nums">{formatCount(page.medianViews)}</TableCell>
          <TableCell className="text-right tabular-nums">{page.breakouts90d}</TableCell>
          <TableCell className="min-w-28">
            {page.lastListedAt ? (
              <span className="flex flex-col">
                <RelativeTime value={page.lastListedAt} format="relative" />
                {source ? <span className="text-muted-foreground text-xs">{source}</span> : null}
              </span>
            ) : (
              <span className="text-muted-foreground">Never</span>
            )}
          </TableCell>
          <TableCell>{refreshLabel(page)}</TableCell>
          <TableCell className="pr-(--card-pad)">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`More for ${pageLabel(page)}`}>
                  <MoreHorizontalIcon aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <PageMenuItems
                  kit={DROPDOWN_KIT}
                  page={page}
                  workspaceSlug={workspaceSlug}
                  onRemove={onRemove}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          </TableCell>
        </TableRow>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-52">
        <PageMenuItems
          kit={CONTEXT_KIT}
          page={page}
          workspaceSlug={workspaceSlug}
          onRemove={onRemove}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * What can be done to the selected pages. It keeps its height with nothing selected, so the table
 * does not move when the first box is ticked.
 */
function BulkBar({ pages, onDone }: { pages: ResearchPage[]; onDone: () => void }) {
  const refresh = useRefreshPage();
  const update = useUpdatePage();
  const [busy, setBusy] = useState<null | "refresh" | "pause">(null);
  const [removing, setRemoving] = useState(false);
  const none = pages.length === 0;

  const refreshAll = async () => {
    setBusy("refresh");
    let started = 0;
    const skipped: string[] = [];
    for (const page of pages) {
      if (page.platform === "facebook" || page.status !== "active") {
        skipped.push(pageName(page));
        continue;
      }
      try {
        await refresh.mutateAsync(page);
        started += 1;
      } catch (error) {
        skipped.push(pageName(page));
        if (!isApiError(error, 409)) toast.error(errorMessage(error));
      }
    }
    setBusy(null);
    toast.success(started === 1 ? "1 page is being listed" : `${started} pages are being listed`, {
      description:
        skipped.length > 0
          ? `Skipped ${skipped.join(", ")}: already scanning, paused, or Facebook.`
          : undefined,
    });
    onDone();
  };

  const pauseAll = async () => {
    setBusy("pause");
    let paused = 0;
    for (const page of pages) {
      if (page.status !== "active") continue;
      try {
        await update.mutateAsync({ page, body: { status: "paused" } });
        paused += 1;
      } catch (error) {
        toast.error(errorMessage(error));
      }
    }
    setBusy(null);
    toast.success(paused === 1 ? "1 page paused" : `${paused} pages paused`);
    onDone();
  };

  return (
    <div
      data-slot="pages-bulk"
      className="flex min-h-12 flex-wrap items-center gap-2 border-divider border-b px-(--card-pad) pb-3"
    >
      <span className="mr-auto text-muted-foreground text-sm tabular-nums">
        {none ? "Select pages to refresh, pause or remove them." : `${pages.length} selected`}
      </span>
      <Button size="sm" variant="outline" disabled={none || busy !== null} onClick={refreshAll}>
        <RefreshCwIcon aria-hidden="true" />
        <ButtonLabel labels={["Refresh now", "Refreshing…"]}>
          {busy === "refresh" ? "Refreshing…" : "Refresh now"}
        </ButtonLabel>
      </Button>
      <Button size="sm" variant="outline" disabled={none || busy !== null} onClick={pauseAll}>
        <PauseIcon aria-hidden="true" />
        <ButtonLabel labels={["Pause", "Pausing…"]}>
          {busy === "pause" ? "Pausing…" : "Pause"}
        </ButtonLabel>
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={none || busy !== null}
        onClick={() => setRemoving(true)}
      >
        <Trash2Icon aria-hidden="true" />
        Remove
      </Button>
      <RemovePagesDialog
        pages={pages}
        open={removing}
        onOpenChange={setRemoving}
        onRemoved={onDone}
      />
    </div>
  );
}

/** Confirms removing pages: their posts, extractions and frames go with them. */
function RemovePagesDialog({
  pages,
  open,
  onOpenChange,
  onRemoved,
}: {
  pages: ResearchPage[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRemoved: () => void;
}) {
  const remove = useDeletePage();
  const [pending, setPending] = useState(false);
  const what = pages.length === 1 && pages[0] ? pageName(pages[0]) : `${pages.length} pages`;

  const confirm = async () => {
    setPending(true);
    try {
      for (const page of pages) await remove.mutateAsync(page);
      onOpenChange(false);
      toast.success(`Removed ${what}`);
      onRemoved();
    } catch {
      // The error shows in the dialog.
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) remove.reset();
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="min-w-0 break-words">Remove {what}?</AlertDialogTitle>
          <AlertDialogDescription>
            Their listed posts, breakdowns and frames are deleted, and their tasks are cancelled.
            Page reports stay in the knowledge base. To keep the data, pause the pages instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.error ? (
          <p
            role="alert"
            className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
          >
            {errorMessage(remove.error, "Couldn't remove the pages. Try again.")}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>Keep</AlertDialogCancel>
          <Button variant="destructive" onClick={confirm} disabled={pending}>
            <ButtonLabel labels={["Remove", "Removing…"]}>
              {pending ? "Removing…" : "Remove"}
            </ButtonLabel>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The table's placeholder: its header and rows of a loaded row's height. */
function PagesTableSkeleton({ rows }: { rows: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col">
      <div className="min-h-12 border-divider border-b px-(--card-pad) pb-3">
        <Skeleton className="h-5 w-64" />
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10" />
            {COLUMNS.map((column) => (
              <TableHead key={column.key}>{column.label}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {Array.from({ length: rows }, (_, index) => (
            <TableRow key={index}>
              <TableCell>
                <Skeleton className="size-4" />
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-2.5">
                  <Skeleton className="size-8 rounded-full" />
                  <Skeleton className="h-9 w-40" />
                </div>
              </TableCell>
              {Array.from({ length: COLUMNS.length - 1 }, (_, cell) => (
                <TableCell key={cell}>
                  <Skeleton className="h-5 w-14" />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
