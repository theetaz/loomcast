import type { KeptItem, Workspace } from "@loomcast/contracts";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleCheckIcon, CloudUploadIcon, MoreHorizontalIcon, Trash2Icon } from "lucide-react";
import { Fragment, type KeyboardEvent, type MouseEvent, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { platformLabel } from "@/features/channels/platforms";
import { ItemLink, useItemLinkOptions } from "@/features/content-item/ItemLink";
import { formatBytes } from "@/features/content-item/media-format";
import { Poster } from "@/features/review-queue/Poster";
import { SettingsCard, TableSkeleton } from "@/features/settings/SettingsCard";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";
import { workspacesQueryOptions } from "@/features/workspaces/queries";
import { errorMessage, isApiError } from "@/lib/api";
import { formatCount } from "./format";
import {
  archiveSettingsQueryOptions,
  keptQueryOptions,
  useArchiveKept,
  useDeleteKept,
} from "./queries";

/** Rows shown before "Show more". */
const ROWS_STEP = 50;
/** Items named in the delete dialog before "and n more". */
const NAMED_IN_DIALOG = 8;

type Action = { kind: "archive" | "delete"; items: KeptItem[] } | null;

/** `Failed on Instagram`, `Missed on Facebook`, `Cancelled`; the worst first, then `+n more`. */
export function keptReason(item: KeptItem): { label: string; all: string } {
  const rank = { failed: 0, missed: 1, cancelled: 2 } as const;
  const words = (post: KeptItem["posts"][number]) =>
    post.status === "cancelled"
      ? "Cancelled"
      : `${post.status === "failed" ? "Failed" : "Missed"} on ${platformLabel(post.platform)}`;
  const sorted = [...item.posts].sort((a, b) => rank[a.status] - rank[b.status]);
  const first = sorted[0];
  if (!first) return { label: "Never published", all: "Never published" };
  const more = sorted.length - 1;
  return {
    label: more > 0 ? `${words(first)} +${more} more` : words(first),
    all: sorted.map(words).join(", "),
  };
}

function totals(items: readonly KeptItem[]) {
  return {
    files: items.reduce((sum, item) => sum + item.files, 0),
    bytes: items.reduce((sum, item) => sum + item.bytes, 0),
  };
}

/** The Kept on server card: media of posts that never went out, grouped by workspace. */
export function KeptList({ driveConnected }: { driveConnected: boolean }) {
  const query = useInfiniteQuery(keptQueryOptions());
  const workspaces = useQuery(workspacesQueryOptions());
  const settings = useQuery(archiveSettingsQueryOptions());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Map<string, "archive" | "delete">>(new Map());
  const [shown, setShown] = useState(ROWS_STEP);
  const [action, setAction] = useState<Action>(null);
  const lastToggled = useRef<number | null>(null);
  const headerCheckbox = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const itemLink = useItemLinkOptions();

  const all = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const visible = all.slice(0, shown);
  const hiddenCount = all.length - visible.length + (query.hasNextPage ? ROWS_STEP : 0);
  const chosen = all.filter((item) => selected.has(item.itemId));
  const chosenTotals = totals(chosen);

  const groups = useMemo(() => {
    const byWorkspace = new Map<string, KeptItem[]>();
    for (const item of visible) {
      const list = byWorkspace.get(item.workspaceId) ?? [];
      list.push(item);
      byWorkspace.set(item.workspaceId, list);
    }
    return [...byWorkspace];
  }, [visible]);

  const setMany = (ids: readonly string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const toggleRow = (index: number, shift: boolean) => {
    const item = visible[index];
    if (!item) return;
    const on = !selected.has(item.itemId);
    if (shift && lastToggled.current !== null) {
      const [from, to] = [lastToggled.current, index].sort((a, b) => a - b) as [number, number];
      setMany(
        visible.slice(from, to + 1).map((entry) => entry.itemId),
        on,
      );
    } else {
      setMany([item.itemId], on);
    }
    lastToggled.current = index;
  };

  const onTableKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && selected.size > 0) {
      event.stopPropagation();
      setSelected(new Set());
    }
  };

  const markBusy = (items: readonly KeptItem[], kind: "archive" | "delete" | null) =>
    setBusy((prev) => {
      const next = new Map(prev);
      for (const item of items) {
        if (kind === null) next.delete(item.itemId);
        else next.set(item.itemId, kind);
      }
      return next;
    });

  const workspaceOf = (id: string): Workspace | undefined =>
    workspaces.data?.find((workspace) => workspace.id === id);

  const allState =
    chosen.length === 0 ? false : chosen.length === all.length ? true : ("indeterminate" as const);
  const days = settings.data?.afterDays ?? 30;

  return (
    <SettingsCard
      title="Kept on server"
      count={query.isSuccess ? all.length : null}
      busy={query.isPending}
      action={
        <div className="flex flex-wrap items-center gap-2 max-md:w-full">
          <span role="status" aria-live="polite" className="text-sm text-text-2 tnum max-md:w-full">
            {chosen.length === 0
              ? "None selected"
              : `${formatCount(chosen.length)} selected · ${formatBytes(chosenTotals.bytes)}`}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={chosen.length === 0 || !driveConnected}
            title={driveConnected ? undefined : "Connect Google Drive first."}
            onClick={() => setAction({ kind: "archive", items: chosen })}
            className="max-md:flex-1"
          >
            <CloudUploadIcon aria-hidden="true" />
            Archive to Drive anyway
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={chosen.length === 0}
            onClick={() => setAction({ kind: "delete", items: chosen })}
            className="text-destructive max-md:flex-1"
          >
            <Trash2Icon aria-hidden="true" />
            Delete from server
          </Button>
        </div>
      }
    >
      <p className="px-(--card-pad) pb-2 text-sm text-text-2">
        Media of posts that failed, were missed or were cancelled and never went out. Loomcast keeps
        it until you decide.
      </p>
      {query.isPending ? (
        <TableSkeleton columns={["w-28", "w-12", "w-16"]} />
      ) : query.isError ? (
        <ErrorState
          size="compact"
          title="Couldn't load the kept media"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : all.length === 0 ? (
        <EmptyState
          size="compact"
          icon={CircleCheckIcon}
          title="Nothing is being kept"
          description={`Media of posts that never went out shows up here once it is older than ${days} days.`}
        />
      ) : (
        <Table aria-label="Media kept on the server" className="table-fixed" onKeyDown={onTableKey}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10">
                <Checkbox
                  ref={headerCheckbox}
                  aria-label="Select all kept media"
                  checked={allState}
                  onCheckedChange={(checked) =>
                    setMany(
                      all.map((item) => item.itemId),
                      checked === true,
                    )
                  }
                />
              </TableHead>
              <TableHead>Item</TableHead>
              <TableHead className="hidden w-1/4 md:table-cell">Why it's kept</TableHead>
              <TableHead className="hidden w-28 lg:table-cell">Last try</TableHead>
              <TableHead className="hidden w-16 text-right md:table-cell">Files</TableHead>
              <TableHead className="hidden w-24 text-right sm:table-cell">Size</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map(([workspaceId, items]) => {
              const workspace = workspaceOf(workspaceId);
              const name = workspace?.name ?? "Workspace";
              const picked = items.filter((item) => selected.has(item.itemId)).length;
              const group = totals(items);
              return (
                <Fragment key={workspaceId}>
                  <TableRow className="h-9 bg-muted/40 hover:bg-muted/40">
                    <TableCell className="py-1">
                      <Checkbox
                        aria-label={`Select all in ${name}`}
                        checked={
                          picked === 0 ? false : picked === items.length ? true : "indeterminate"
                        }
                        onCheckedChange={(checked) =>
                          setMany(
                            items.map((item) => item.itemId),
                            checked === true,
                          )
                        }
                      />
                    </TableCell>
                    <TableCell colSpan={5} className="py-1">
                      <span className="flex min-w-0 items-center gap-2">
                        {workspace ? <WorkspaceAvatar workspace={workspace} /> : null}
                        <span className="truncate font-medium">{name}</span>
                        <span className="ml-auto shrink-0 text-muted-foreground text-xs tnum">
                          {formatCount(items.length)} items · {formatBytes(group.bytes)}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="py-1" />
                  </TableRow>
                  {items.map((item) => {
                    const index = visible.indexOf(item);
                    const reason = keptReason(item);
                    const working = busy.get(item.itemId);
                    const files = `${formatCount(item.files)} ${item.files === 1 ? "file" : "files"}`;
                    return (
                      <TableRow
                        key={item.itemId}
                        aria-label={`${item.title}, ${reason.label}, ${files}, ${formatBytes(item.bytes)}`}
                      >
                        <TableCell>
                          <Checkbox
                            aria-label={`Select ${item.title}`}
                            checked={selected.has(item.itemId)}
                            disabled={working !== undefined}
                            onClick={(event: MouseEvent) => {
                              event.preventDefault();
                              toggleRow(index, event.shiftKey);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === " ") {
                                event.preventDefault();
                                toggleRow(index, event.shiftKey);
                              }
                            }}
                          />
                        </TableCell>
                        <TableCell>
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Poster preview={item.preview} className="w-7" />
                            <span className="flex min-w-0 flex-col">
                              <ItemLink
                                itemId={item.itemId}
                                workspace={item.workspaceId}
                                from={{ key: "videos" }}
                                className="truncate font-medium text-foreground hover:underline"
                              >
                                {item.title}
                              </ItemLink>
                              <span className="truncate text-muted-foreground text-xs md:hidden">
                                {reason.label} · {files} · {formatBytes(item.bytes)}
                              </span>
                              {item.seriesName ? (
                                <span className="hidden truncate text-muted-foreground text-xs md:block">
                                  {item.seriesName}
                                </span>
                              ) : null}
                            </span>
                          </span>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <span
                            className="inline-flex min-w-0 items-center gap-2"
                            title={reason.all}
                          >
                            <StatusDot
                              tone={
                                item.posts.some((post) => post.status !== "cancelled")
                                  ? "red"
                                  : "gray"
                              }
                            />
                            <span className="truncate">{reason.label}</span>
                          </span>
                        </TableCell>
                        <TableCell className="hidden text-text-2 lg:table-cell">
                          {item.posts[0] ? <RelativeTime value={item.posts[0].scheduledAt} /> : "—"}
                        </TableCell>
                        <TableCell className="hidden text-right tnum md:table-cell">
                          {formatCount(item.files)}
                        </TableCell>
                        <TableCell className="hidden text-right tnum sm:table-cell">
                          <span className="inline-grid justify-items-end">
                            <span className="col-start-1 row-start-1">
                              {working === "archive"
                                ? "Archiving…"
                                : working === "delete"
                                  ? "Deleting…"
                                  : formatBytes(item.bytes)}
                            </span>
                            <span aria-hidden="true" className="invisible col-start-1 row-start-1">
                              Archiving…
                            </span>
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Actions for ${item.title}`}
                                disabled={working !== undefined}
                              >
                                <MoreHorizontalIcon aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onSelect={() =>
                                  void navigate(
                                    itemLink(item.itemId, { key: "videos" }, undefined, {
                                      workspace: item.workspaceId,
                                    }),
                                  )
                                }
                              >
                                Open item
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={!driveConnected}
                                onSelect={() => setAction({ kind: "archive", items: [item] })}
                              >
                                Archive to Drive anyway
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => setAction({ kind: "delete", items: [item] })}
                              >
                                Delete from server
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </Fragment>
              );
            })}
            {hiddenCount > 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="p-1">
                  <Button
                    variant="ghost"
                    className="w-full"
                    disabled={query.isFetchingNextPage}
                    onClick={() => {
                      if (all.length - shown < ROWS_STEP && query.hasNextPage)
                        void query.fetchNextPage();
                      setShown((value) => value + ROWS_STEP);
                    }}
                  >
                    Show {formatCount(Math.min(ROWS_STEP, hiddenCount))} more
                  </Button>
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      )}
      <KeptActionDialog
        action={action}
        onClose={() => setAction(null)}
        onStarted={(items, kind) => markBusy(items, kind)}
        onDone={(items) => {
          markBusy(items, null);
          setSelected(new Set());
          headerCheckbox.current?.focus();
        }}
        onPartial={(failedItems) => setSelected(new Set(failedItems.map((item) => item.itemId)))}
      />
    </SettingsCard>
  );
}

function KeptActionDialog({
  action,
  onClose,
  onStarted,
  onDone,
  onPartial,
}: {
  action: Action;
  onClose: () => void;
  onStarted: (items: KeptItem[], kind: "archive" | "delete") => void;
  onDone: (items: KeptItem[]) => void;
  onPartial: (failed: KeptItem[]) => void;
}) {
  const archive = useArchiveKept();
  const remove = useDeleteKept();
  const [last, setLast] = useState(action);
  if (action !== null && action !== last) setLast(action);
  const shown = action ?? last;
  const items = shown?.items ?? [];
  const sum = totals(items);
  const one = items.length === 1 ? items[0] : undefined;
  const pending = archive.isPending || remove.isPending;
  const assetIds = items.flatMap((item) => item.assetIds);
  const error = shown?.kind === "archive" ? archive.error : remove.error;

  const close = () => {
    if (pending) return;
    archive.reset();
    remove.reset();
    onClose();
  };

  const confirm = () => {
    if (!shown || pending) return;
    if (shown.kind === "archive") {
      archive.mutate(
        { assetIds },
        {
          onSuccess: () => {
            onStarted(items, "archive");
            onClose();
            toast.success(`Archiving ${formatCount(items.length)} items`, {
              description: "They leave this list as they finish.",
            });
            onDone([]);
          },
        },
      );
      return;
    }
    onStarted(items, "delete");
    remove.mutate(
      { assetIds },
      {
        onSuccess: (result) => {
          onClose();
          onDone(items);
          if (result.failed.length > 0) {
            const failedIds = new Set(result.failed.map((entry) => entry.assetId));
            const failedItems = items.filter((item) =>
              item.assetIds.some((id) => failedIds.has(id)),
            );
            toast.warning(
              `Deleted ${formatCount(items.length - failedItems.length)} of ${formatCount(items.length)}`,
              {
                description: `${formatCount(failedItems.length)} couldn't be deleted and are still listed.`,
              },
            );
            onPartial(failedItems);
            return;
          }
          toast.success(`Deleted media of ${formatCount(items.length)} items`, {
            description: `${formatBytes(result.bytesFreed)} freed.`,
          });
        },
        onError: () => onDone(items),
      },
    );
  };

  const archiveError = error
    ? isApiError(error, 409) && error.code === "archive_unavailable"
      ? "Google Drive isn't connected on this environment."
      : errorMessage(
          error,
          shown?.kind === "archive"
            ? "Couldn't start archiving. Try again."
            : "Couldn't delete the media. Try again.",
        )
    : null;

  return (
    <AlertDialog open={action !== null} onOpenChange={(open) => !open && close()}>
      <AlertDialogContent>
        {shown?.kind === "archive" ? (
          <AlertDialogHeader>
            <AlertDialogTitle className="min-w-0 break-words">
              {one
                ? `Archive "${one.title}" to Google Drive?`
                : `Archive ${formatCount(items.length)} items to Google Drive?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {formatCount(sum.files)} files ({formatBytes(sum.bytes)}) move to Google Drive and are
              deleted from this server. Their posts never went out. You can restore the files later.
            </AlertDialogDescription>
          </AlertDialogHeader>
        ) : (
          <AlertDialogHeader>
            <AlertDialogTitle className="min-w-0 break-words">
              {one
                ? `Delete the media of "${one.title}"?`
                : `Delete ${formatCount(items.length)} items' media from this server?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {formatCount(sum.files)} files ({formatBytes(sum.bytes)}) are deleted for good. They
              are not in Google Drive, so they can't be restored. The items, their records and their
              thumbnails stay.
            </AlertDialogDescription>
            <ScrollArea className="max-h-40">
              <ul className="flex flex-col gap-1 text-sm">
                {items.slice(0, NAMED_IN_DIALOG).map((item) => (
                  <li key={item.itemId} className="flex justify-between gap-3">
                    <span className="truncate">{item.title}</span>
                    <span className="shrink-0 text-text-2 tnum">
                      {formatCount(item.files)} · {formatBytes(item.bytes)}
                    </span>
                  </li>
                ))}
                {items.length > NAMED_IN_DIALOG ? (
                  <li className="text-text-2">
                    and {formatCount(items.length - NAMED_IN_DIALOG)} more
                  </li>
                ) : null}
              </ul>
            </ScrollArea>
          </AlertDialogHeader>
        )}
        {archiveError ? (
          <p
            role="alert"
            className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
          >
            {archiveError}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus={shown?.kind === "delete"}>Cancel</AlertDialogCancel>
          {shown?.kind === "archive" ? (
            <Button onClick={confirm} disabled={pending}>
              <ButtonLabel labels={["Archive", "Starting…"]}>
                {pending ? "Starting…" : "Archive"}
              </ButtonLabel>
            </Button>
          ) : (
            <Button variant="destructive" onClick={confirm} disabled={pending}>
              <ButtonLabel labels={["Delete", "Deleting…"]}>
                {pending ? "Deleting…" : "Delete"}
              </ButtonLabel>
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
